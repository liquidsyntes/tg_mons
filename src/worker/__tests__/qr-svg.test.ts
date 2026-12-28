import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { encodeQrMatrix, renderQrSvg, type QrEcLevel, type QrMatrix } from '../qr-svg';
import { createQrAuthServer, MAX_PASSWORD_BODY_BYTES } from '../auth';

const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466];
const EC_PER_BLOCK: Record<QrEcLevel, number[]> = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22],
};
const NUM_BLOCKS: Record<QrEcLevel, number[]> = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8],
};
const ALIGNMENT_COORDS: number[][] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
];

function gfMul(a: number, b: number): number {
  let p = 0;
  let x = a;
  let y = b;
  for (let i = 0; i < 8; i++) {
    if ((y & 1) !== 0) p ^= x;
    const hi = x & 0x80;
    x = (x << 1) & 0xff;
    if (hi !== 0) x ^= 0x1d;
    y >>>= 1;
  }
  return p;
}

function gfPowAlpha(exp: number): number {
  let val = 1;
  for (let i = 0; i < exp; i++) {
    val = gfMul(val, 0x02);
  }
  return val;
}

function evaluateRsSyndrome(codewordPoly: Uint8Array, rootIndex: number): number {
  const root = gfPowAlpha(rootIndex);
  let acc = 0;
  for (const coeff of codewordPoly) {
    acc = gfMul(acc, root) ^ coeff;
  }
  return acc;
}

function bchRemainder(value: number, generator: number, generatorDegree: number): number {
  let rem = value;
  for (let bit = 30; bit >= generatorDegree; bit--) {
    if (((rem >>> bit) & 1) !== 0) {
      rem ^= generator << (bit - generatorDegree);
    }
  }
  return rem;
}

function unmaskPredicate(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      throw new Error(`Unexpected mask ${mask}`);
  }
}

function buildFunctionMap(version: number): boolean[][] {
  const size = 17 + 4 * version;
  const fn = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  for (let i = 0; i < size; i++) {
    fn[6][i] = true;
    fn[i][6] = true;
  }

  for (const [tr, lc] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ] as const) {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = tr + dy;
        const c = lc + dx;
        if (r >= 0 && r < size && c >= 0 && c < size) fn[r][c] = true;
      }
    }
  }

  const coords = ALIGNMENT_COORDS[version];
  for (const r of coords) {
    for (const c of coords) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) {
        continue;
      }
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          fn[r + dy][c + dx] = true;
        }
      }
    }
  }

  for (let i = 0; i <= 8; i++) {
    fn[i][8] = true;
    fn[8][i] = true;
  }
  for (let i = 0; i < 8; i++) {
    fn[8][size - 1 - i] = true;
    fn[size - 1 - i][8] = true;
  }

  if (version >= 7) {
    for (let r = 0; r < 6; r++) {
      for (let c = size - 11; c <= size - 9; c++) {
        fn[r][c] = true;
        fn[c][r] = true;
      }
    }
  }

  return fn;
}

function decodeQrMatrixIndependently(matrix: QrMatrix): {
  decodedText: string;
  ecLevel: QrEcLevel;
  mask: number;
} {
  const { modules, size, version } = matrix;
  expect(size).toBe(21 + 4 * (version - 1));

  // Read both 15-bit format strings
  let formatCopy1 = 0;
  const copy1Coords: Array<[number, number]> = [
    [0, 8],
    [1, 8],
    [2, 8],
    [3, 8],
    [4, 8],
    [5, 8],
    [7, 8],
    [8, 8],
    [8, 7],
    [8, 5],
    [8, 4],
    [8, 3],
    [8, 2],
    [8, 1],
    [8, 0],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = copy1Coords[i];
    if (modules[r][c]) formatCopy1 |= 1 << i;
  }

  let formatCopy2 = 0;
  for (let i = 0; i < 8; i++) {
    if (modules[8][size - 1 - i]) formatCopy2 |= 1 << i;
  }
  for (let i = 8; i < 15; i++) {
    if (modules[size - 15 + i][8]) formatCopy2 |= 1 << i;
  }

  expect(formatCopy1).toBe(formatCopy2);
  // Dark module must always be set
  expect(modules[size - 8][8]).toBe(true);

  const unmaskedFormat = formatCopy1 ^ 0x5412;
  expect(bchRemainder(unmaskedFormat, 0x537, 10)).toBe(0);

  const formatData = unmaskedFormat >>> 10;
  const ecIndicator = formatData >>> 3;
  const mask = formatData & 0b111;
  const ecLevel: QrEcLevel = ecIndicator === 0b01 ? 'L' : 'M';
  expect([0b00, 0b01]).toContain(ecIndicator);

  // Check 18-bit version info for version >= 7
  if (version >= 7) {
    let verTopRight = 0;
    let verBottomLeft = 0;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      if (modules[b][a]) verTopRight |= 1 << i;
      if (modules[a][b]) verBottomLeft |= 1 << i;
    }
    expect(verTopRight).toBe(verBottomLeft);
    expect(bchRemainder(verTopRight, 0x1f25, 12)).toBe(0);
    expect(verTopRight >>> 12).toBe(version);
  }

  // Read and unmask zigzag data stream
  const fnMap = buildFunctionMap(version);
  const rawBits: number[] = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!fnMap[r][c]) {
          const bit = modules[r][c] !== unmaskPredicate(mask, r, c) ? 1 : 0;
          rawBits.push(bit);
        }
      }
    }
    upward = !upward;
  }

  const totalCodewords = TOTAL_CODEWORDS[version];
  const expectedRemainderBits = version >= 2 && version <= 6 ? 7 : 0;
  expect(rawBits.length).toBe(totalCodewords * 8 + expectedRemainderBits);

  const interleaved = new Uint8Array(totalCodewords);
  for (let i = 0; i < totalCodewords; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) {
      byte = (byte << 1) | rawBits[i * 8 + b];
    }
    interleaved[i] = byte;
  }

  // De-interleave blocks and verify Reed-Solomon syndromes === 0
  const numBlocks = NUM_BLOCKS[ecLevel][version];
  const ecPerBlock = EC_PER_BLOCK[ecLevel][version];
  const numShortBlocks = numBlocks - (totalCodewords % numBlocks);
  const shortDataLen = Math.floor(totalCodewords / numBlocks) - ecPerBlock;

  const dataBlocks = Array.from(
    { length: numBlocks },
    (_, i) => new Uint8Array(shortDataLen + (i < numShortBlocks ? 0 : 1)),
  );
  const ecBlocks = Array.from({ length: numBlocks }, () => new Uint8Array(ecPerBlock));

  let idx = 0;
  for (let col = 0; col < shortDataLen + 1; col++) {
    for (let blk = 0; blk < numBlocks; blk++) {
      if (col < dataBlocks[blk].length) {
        dataBlocks[blk][col] = interleaved[idx++];
      }
    }
  }
  for (let col = 0; col < ecPerBlock; col++) {
    for (let blk = 0; blk < numBlocks; blk++) {
      ecBlocks[blk][col] = interleaved[idx++];
    }
  }
  expect(idx).toBe(totalCodewords);

  const sequentialData: number[] = [];
  for (let blk = 0; blk < numBlocks; blk++) {
    const fullBlock = new Uint8Array(dataBlocks[blk].length + ecPerBlock);
    fullBlock.set(dataBlocks[blk], 0);
    fullBlock.set(ecBlocks[blk], dataBlocks[blk].length);
    for (let rootIdx = 0; rootIdx < ecPerBlock; rootIdx++) {
      expect(evaluateRsSyndrome(fullBlock, rootIdx)).toBe(0);
    }
    for (const b of dataBlocks[blk]) {
      sequentialData.push(b);
    }
  }

  // Parse Byte mode bitstream
  const dataBits: number[] = [];
  for (const byte of sequentialData) {
    for (let b = 7; b >= 0; b--) {
      dataBits.push((byte >>> b) & 1);
    }
  }

  const readBits = (offset: number, len: number): number => {
    let val = 0;
    for (let i = 0; i < len; i++) {
      val = (val << 1) | dataBits[offset + i];
    }
    return val;
  };

  expect(readBits(0, 4)).toBe(0b0100);
  const countLen = version <= 9 ? 8 : 16;
  const byteCount = readBits(4, countLen);
  const payload = new Uint8Array(byteCount);
  let bitCursor = 4 + countLen;
  for (let i = 0; i < byteCount; i++) {
    payload[i] = readBits(bitCursor, 8);
    bitCursor += 8;
  }

  return {
    decodedText: new TextDecoder().decode(payload),
    ecLevel,
    mask,
  };
}

function assertFinderAndTimingPatterns(matrix: QrMatrix): void {
  const { modules, size } = matrix;
  const origins: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];

  for (const [topRow, leftCol] of origins) {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = topRow + dy;
        const c = leftCol + dx;
        if (r >= 0 && r < size && c >= 0 && c < size) {
          const dist = Math.max(Math.abs(dy - 3), Math.abs(dx - 3));
          const expectedDark = dist !== 2 && dist !== 4;
          expect(modules[r][c]).toBe(expectedDark);
        }
      }
    }
  }

  // Timing patterns between finder separators (skipping alignment pattern overlaps)
  const align = new Set(ALIGNMENT_COORDS[matrix.version]);
  for (let i = 8; i <= size - 9; i++) {
    const overlapsAlign = [...align].some((center) => center !== 6 && Math.abs(i - center) <= 2);
    if (!overlapsAlign) {
      expect(modules[6][i]).toBe(i % 2 === 0);
      expect(modules[i][6]).toBe(i % 2 === 0);
    }
  }
}

describe('QR SVG encoder (src/worker/qr-svg.ts)', () => {
  it('encodes short and typical tg://login tokens with valid finder/timing patterns and zero RS syndromes', () => {
    const shortUrl = 'tg://login?token=AbCdEf123456';
    const typicalUrl =
      'tg://login?token=AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8w';

    for (const sample of [shortUrl, typicalUrl]) {
      const matrix = encodeQrMatrix(sample);
      assertFinderAndTimingPatterns(matrix);
      const decoded = decodeQrMatrixIndependently(matrix);
      expect(decoded.decodedText).toBe(sample);
      expect(decoded.ecLevel).toBe('M');
      expect(decoded.mask).toBe(matrix.mask);
    }
  });

  it('encodes long tg://login tokens across version >= 10 (16-bit length + 18-bit version info) and level L up to ~330 bytes', () => {
    const longTokenM = 'tg://login?token=' + 'A1b2C3d4_-'.repeat(24);
    const matrixM = encodeQrMatrix(longTokenM, 'M');
    expect(matrixM.version).toBeGreaterThanOrEqual(10);
    assertFinderAndTimingPatterns(matrixM);
    expect(decodeQrMatrixIndependently(matrixM).decodedText).toBe(longTokenM);

    const longTokenL = 'tg://login?token=' + 'XyZ987_-QwEr'.repeat(26);
    const matrixL = encodeQrMatrix(longTokenL, 'L');
    expect(matrixL.version).toBeGreaterThanOrEqual(11);
    assertFinderAndTimingPatterns(matrixL);
    const decodedL = decodeQrMatrixIndependently(matrixL);
    expect(decodedL.decodedText).toBe(longTokenL);
    expect(decodedL.ecLevel).toBe('L');
  });

  it('renders crisp SVG with >= 4 module quiet zone matching the QR matrix 1-to-1', () => {
    const url = 'tg://login?token=test_token_base64url_value_12345';
    const margin = 4;
    const matrix = encodeQrMatrix(url);
    const svg = renderQrSvg(url, { margin, pixelSize: 260 });

    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('<rect width="100%" height="100%" fill="#ffffff"/>');
    expect(svg).not.toContain('api.qrserver.com');

    const expectedTotal = matrix.size + margin * 2;
    expect(svg).toContain(`viewBox="0 0 ${expectedTotal} ${expectedTotal}"`);

    const coordMatches = [...svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)];
    const darkSet = new Set<string>();
    for (const match of coordMatches) {
      const x = Number(match[1]);
      const y = Number(match[2]);
      expect(x).toBeGreaterThanOrEqual(margin);
      expect(y).toBeGreaterThanOrEqual(margin);
      expect(x).toBeLessThan(matrix.size + margin);
      expect(y).toBeLessThan(matrix.size + margin);
      darkSet.add(`${y - margin},${x - margin}`);
    }

    let expectedDarkCount = 0;
    for (let r = 0; r < matrix.size; r++) {
      for (let c = 0; c < matrix.size; c++) {
        if (matrix.modules[r][c]) {
          expectedDarkCount++;
          expect(darkSet.has(`${r},${c}`)).toBe(true);
        } else {
          expect(darkSet.has(`${r},${c}`)).toBe(false);
        }
      }
    }
    expect(darkSet.size).toBe(expectedDarkCount);
  });

  it('rejects empty strings, oversized payloads, and quiet zone margins smaller than 4', () => {
    expect(() => encodeQrMatrix('')).toThrow(/empty/i);
    expect(() => renderQrSvg('')).toThrow(/empty/i);
    expect(() => encodeQrMatrix('x'.repeat(400), 'M')).toThrow(/too large/i);
    expect(() => encodeQrMatrix('x'.repeat(500), 'L')).toThrow(/too large/i);
    expect(() => renderQrSvg('tg://login?token=abc', { margin: 3 })).toThrow(/margin/i);
    expect(() => renderQrSvg('tg://login?token=abc', { pixelSize: 0 })).toThrow(/pixelSize/i);
  });

  it('round-trips UTF-8 multibyte strings in Byte mode', () => {
    const utf8Sample = 'TgMon: вход по QR-коду 12345';
    const matrix = encodeQrMatrix(utf8Sample);
    expect(decodeQrMatrixIndependently(matrix).decodedText).toBe(utf8Sample);
  });
});

describe('Local QR Auth HTTP server (src/worker/auth.ts)', () => {
  it('contains no external URLs in auth.ts and enforces X-Auth-Token CSRF, no-store, and body size limit', async () => {
    const authSource = fs.readFileSync(path.resolve(__dirname, '../auth.ts'), 'utf-8');
    expect(authSource).not.toContain('api.qrserver.com');
    expect(authSource).not.toContain('https://');
    expect(authSource).not.toContain('function escapeHtml');
    expect(authSource).not.toContain('\u2014');

    const qrSvgSource = fs.readFileSync(path.resolve(__dirname, '../qr-svg.ts'), 'utf-8');
    expect(qrSvgSource).not.toContain('\u2014');

    const onPassword = vi.fn();
    const controller = createQrAuthServer({
      deviceModel: 'TgMon <Local> Dev',
      onPassword,
    });

    await new Promise<void>((resolve) => controller.server.listen(0, '127.0.0.1', resolve));
    const { port } = controller.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. HTML page has no external URLs, escapes deviceModel, and sets Cache-Control: no-store
      const pageRes = await fetch(`${baseUrl}/`);
      expect(pageRes.status).toBe(200);
      expect(pageRes.headers.get('cache-control')).toBe('no-store');
      const html = await pageRes.text();
      expect(html).not.toContain('api.qrserver.com');
      expect(html).not.toMatch(/https?:\/\//i);
      expect(html).toContain('TgMon &lt;Local&gt; Dev');
      expect(html).toContain(controller.authToken);

      const notFoundRes = await fetch(`${baseUrl}/unknown`);
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.headers.get('cache-control')).toBe('no-store');

      // 2. /state and /password without or with wrong X-Auth-Token return 403
      const unauthState = await fetch(`${baseUrl}/state`);
      expect(unauthState.status).toBe(403);
      expect(unauthState.headers.get('cache-control')).toBe('no-store');

      const wrongTokenState = await fetch(`${baseUrl}/state`, {
        headers: { 'X-Auth-Token': 'wrong-token' },
      });
      expect(wrongTokenState.status).toBe(403);

      const unauthPwd = await fetch(`${baseUrl}/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'secret' }),
      });
      expect(unauthPwd.status).toBe(403);
      expect(onPassword).not.toHaveBeenCalled();

      // Method checks with valid token
      const postState = await fetch(`${baseUrl}/state`, {
        method: 'POST',
        headers: { 'X-Auth-Token': controller.authToken },
      });
      expect(postState.status).toBe(405);

      const getPwd = await fetch(`${baseUrl}/password`, {
        method: 'GET',
        headers: { 'X-Auth-Token': controller.authToken },
      });
      expect(getPwd.status).toBe(405);

      // 3. /state returns updated local SVG across QR refreshes
      controller.setQrUrl('tg://login?token=first_test_token_111');
      const state1Res = await fetch(`${baseUrl}/state`, {
        headers: { 'X-Auth-Token': controller.authToken },
      });
      expect(state1Res.status).toBe(200);
      expect(state1Res.headers.get('cache-control')).toBe('no-store');
      const state1 = (await state1Res.json()) as {
        qrSvg: string;
        need2FaPassword: boolean;
        doneAuth: boolean;
      };
      expect(state1.qrSvg).toContain('<svg ');
      expect(state1.need2FaPassword).toBe(false);
      expect(state1.doneAuth).toBe(false);

      controller.setQrUrl('tg://login?token=second_test_token_222');
      const state2 = (await (
        await fetch(`${baseUrl}/state`, {
          headers: { 'X-Auth-Token': controller.authToken },
        })
      ).json()) as { qrSvg: string };
      expect(state2.qrSvg).toContain('<svg ');
      expect(state2.qrSvg).not.toBe(state1.qrSvg);

      // 4. Oversized POST /password body (> 1024 bytes) is rejected with 413
      const oversizedBody = JSON.stringify({
        password: 'p'.repeat(MAX_PASSWORD_BODY_BYTES + 100),
      });
      const oversizedRes = await fetch(`${baseUrl}/password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Auth-Token': controller.authToken,
        },
        body: oversizedBody,
      });
      expect(oversizedRes.status).toBe(413);
      expect(onPassword).not.toHaveBeenCalled();

      // 5. Malformed JSON returns 400
      const malformedRes = await fetch(`${baseUrl}/password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Auth-Token': controller.authToken,
        },
        body: '{invalid-json',
      });
      expect(malformedRes.status).toBe(400);

      // 6. Valid 2FA password submission succeeds and clears need2FaPassword
      controller.setNeed2FaPassword(true);
      const validPwdRes = await fetch(`${baseUrl}/password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Auth-Token': controller.authToken,
        },
        body: JSON.stringify({ password: '  my-cloud-2fa  ' }),
      });
      expect(validPwdRes.status).toBe(200);
      expect(onPassword).toHaveBeenCalledWith('my-cloud-2fa');

      const stateAfterPwd = (await (
        await fetch(`${baseUrl}/state`, {
          headers: { 'X-Auth-Token': controller.authToken },
        })
      ).json()) as { need2FaPassword: boolean };
      expect(stateAfterPwd.need2FaPassword).toBe(false);
    } finally {
      await new Promise<void>((resolve) => controller.server.close(() => resolve()));
    }
  });
});
