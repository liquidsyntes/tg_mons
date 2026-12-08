export type QrEcLevel = 'L' | 'M';

export interface QrMatrix {
  version: number;
  size: number;
  ecLevel: QrEcLevel;
  mask: number;
  modules: ReadonlyArray<ReadonlyArray<boolean>>;
}

export interface QrSvgOptions {
  margin?: number;
  pixelSize?: number;
  ecLevel?: QrEcLevel;
}

const MIN_VERSION = 1;
const MAX_VERSION = 12;

const TOTAL_CODEWORDS: ReadonlyArray<number> = [
  0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466,
];

const EC_CONFIG: Record<
  QrEcLevel,
  {
    formatBits: number;
    ecCodewordsPerBlock: ReadonlyArray<number>;
    numBlocks: ReadonlyArray<number>;
  }
> = {
  L: {
    formatBits: 0b01,
    ecCodewordsPerBlock: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24],
    numBlocks: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4],
  },
  M: {
    formatBits: 0b00,
    ecCodewordsPerBlock: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22],
    numBlocks: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8],
  },
};

const ALIGNMENT_COORDS: ReadonlyArray<ReadonlyArray<number>> = [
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

function getCountBitLength(version: number): number {
  return version <= 9 ? 8 : 16;
}

function getDataCodewordCount(version: number, ecLevel: QrEcLevel): number {
  const cfg = EC_CONFIG[ecLevel];
  return TOTAL_CODEWORDS[version] - cfg.ecCodewordsPerBlock[version] * cfg.numBlocks[version];
}

function selectVersion(byteLength: number, ecLevel: QrEcLevel): number {
  for (let version = MIN_VERSION; version <= MAX_VERSION; version++) {
    const countBits = getCountBitLength(version);
    const dataBitsCapacity = getDataCodewordCount(version, ecLevel) * 8;
    const neededBits = 4 + countBits + byteLength * 8;
    if (neededBits <= dataBitsCapacity && byteLength < 1 << countBits) {
      return version;
    }
  }
  throw new Error(
    `QR payload is too large (${byteLength} bytes) for supported versions ${MIN_VERSION}..${MAX_VERSION} (level ${ecLevel})`,
  );
}

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function reedSolomonDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) {
        result[j] ^= result[j + 1];
      }
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function reedSolomonRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (const byte of data) {
    const factor = byte ^ result[0];
    result.copyWithin(0, 1);
    result[divisor.length - 1] = 0;
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMul(divisor[i], factor);
    }
  }
  return result;
}

function buildDataCodewords(payload: Uint8Array, version: number, ecLevel: QrEcLevel): Uint8Array {
  const totalDataCodewords = getDataCodewordCount(version, ecLevel);
  const capacityBits = totalDataCodewords * 8;
  const bits: number[] = [];

  const pushBits = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  };

  // Byte mode indicator (0100) + character count + UTF-8 bytes
  pushBits(0b0100, 4);
  pushBits(payload.length, getCountBitLength(version));
  for (const byte of payload) {
    pushBits(byte, 8);
  }

  // Terminator (up to 4 zero bits) and byte alignment
  const terminatorLength = Math.min(4, capacityBits - bits.length);
  pushBits(0, terminatorLength);
  const remainderToByte = (8 - (bits.length % 8)) % 8;
  pushBits(0, remainderToByte);

  const codewords = new Uint8Array(totalDataCodewords);
  const filledBytes = bits.length / 8;
  for (let i = 0; i < filledBytes; i++) {
    let value = 0;
    for (let b = 0; b < 8; b++) {
      value = (value << 1) | bits[i * 8 + b];
    }
    codewords[i] = value;
  }

  for (let i = filledBytes; i < totalDataCodewords; i++) {
    codewords[i] = (i - filledBytes) % 2 === 0 ? 0xec : 0x11;
  }

  return codewords;
}

function buildInterleavedCodewords(
  dataCodewords: Uint8Array,
  version: number,
  ecLevel: QrEcLevel,
): Uint8Array {
  const totalCodewords = TOTAL_CODEWORDS[version];
  const cfg = EC_CONFIG[ecLevel];
  const numBlocks = cfg.numBlocks[version];
  const ecPerBlock = cfg.ecCodewordsPerBlock[version];

  const numShortBlocks = numBlocks - (totalCodewords % numBlocks);
  const shortBlockDataLen = Math.floor(totalCodewords / numBlocks) - ecPerBlock;
  const divisor = reedSolomonDivisor(ecPerBlock);

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < numBlocks; i++) {
    const dataLen = shortBlockDataLen + (i < numShortBlocks ? 0 : 1);
    const block = dataCodewords.subarray(offset, offset + dataLen);
    offset += dataLen;
    dataBlocks.push(block);
    ecBlocks.push(reedSolomonRemainder(block, divisor));
  }

  const result = new Uint8Array(totalCodewords);
  let outIdx = 0;
  const maxDataLen = shortBlockDataLen + 1;

  for (let col = 0; col < maxDataLen; col++) {
    for (let blk = 0; blk < numBlocks; blk++) {
      if (col < dataBlocks[blk].length) {
        result[outIdx++] = dataBlocks[blk][col];
      }
    }
  }

  for (let col = 0; col < ecPerBlock; col++) {
    for (let blk = 0; blk < numBlocks; blk++) {
      result[outIdx++] = ecBlocks[blk][col];
    }
  }

  return result;
}

function getBit(value: number, index: number): boolean {
  return ((value >>> index) & 1) !== 0;
}

function computeFormatBits(ecLevel: QrEcLevel, mask: number): number {
  const data = (EC_CONFIG[ecLevel].formatBits << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  return (version << 12) | rem;
}

function drawFormatBits(
  modules: boolean[][],
  isFunction: boolean[][],
  ecLevel: QrEcLevel,
  mask: number,
): void {
  const size = modules.length;
  const bits = computeFormatBits(ecLevel, mask);

  const setFn = (row: number, col: number, dark: boolean): void => {
    modules[row][col] = dark;
    isFunction[row][col] = true;
  };

  for (let i = 0; i <= 5; i++) setFn(i, 8, getBit(bits, i));
  setFn(7, 8, getBit(bits, 6));
  setFn(8, 8, getBit(bits, 7));
  setFn(8, 7, getBit(bits, 8));
  for (let i = 9; i < 15; i++) setFn(8, 14 - i, getBit(bits, i));

  for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, getBit(bits, i));
  for (let i = 8; i < 15; i++) setFn(size - 15 + i, 8, getBit(bits, i));
  setFn(size - 8, 8, true);
}

function drawFunctionPatterns(
  version: number,
  ecLevel: QrEcLevel,
): { modules: boolean[][]; isFunction: boolean[][] } {
  const size = 17 + version * 4;
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunction = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFn = (row: number, col: number, dark: boolean): void => {
    modules[row][col] = dark;
    isFunction[row][col] = true;
  };

  // Timing patterns
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Three 7x7 finder patterns + 1-module light separators
  const finderOrigins: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];
  for (const [topRow, leftCol] of finderOrigins) {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = topRow + dy;
        const c = leftCol + dx;
        if (r >= 0 && r < size && c >= 0 && c < size) {
          const dist = Math.max(Math.abs(dy - 3), Math.abs(dx - 3));
          setFn(r, c, dist !== 2 && dist !== 4);
        }
      }
    }
  }

  // Alignment patterns
  const coords = ALIGNMENT_COORDS[version];
  for (const r of coords) {
    for (const c of coords) {
      if (
        (r === 6 && c === 6) ||
        (r === 6 && c === size - 7) ||
        (r === size - 7 && c === 6)
      ) {
        continue;
      }
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFn(r + dy, c + dx, Math.max(Math.abs(dy), Math.abs(dx)) !== 1);
        }
      }
    }
  }

  // Reserve format info + dark module
  drawFormatBits(modules, isFunction, ecLevel, 0);

  // Version information blocks for version >= 7
  if (version >= 7) {
    const bits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = getBit(bits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(b, a, bit);
      setFn(a, b, bit);
    }
  }

  return { modules, isFunction };
}

function placeCodewords(
  modules: boolean[][],
  isFunction: ReadonlyArray<ReadonlyArray<boolean>>,
  codewords: Uint8Array,
): void {
  const size = modules.length;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        if (!isFunction[row][col]) {
          let dark = false;
          if (bitIndex < totalBits) {
            dark = getBit(codewords[bitIndex >>> 3], 7 - (bitIndex & 7));
            bitIndex++;
          }
          modules[row][col] = dark;
        }
      }
    }
    upward = !upward;
  }
}

function shouldFlipMask(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      throw new Error(`Invalid QR mask: ${mask}`);
  }
}

function computePenaltyScore(modules: ReadonlyArray<ReadonlyArray<boolean>>): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1 & Rule 3 along rows
  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    let windowBits = modules[r][0] ? 1 : 0;

    for (let c = 1; c < size; c++) {
      const cell = modules[r][c];
      if (cell === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = cell;
        runLen = 1;
      }

      windowBits = ((windowBits << 1) & 0x7ff) | (cell ? 1 : 0);
      if (c >= 10 && (windowBits === 0b00001011101 || windowBits === 0b10111010000)) {
        penalty += 40;
      }
    }
  }

  // Rule 1 & Rule 3 along columns
  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    let windowBits = modules[0][c] ? 1 : 0;

    for (let r = 1; r < size; r++) {
      const cell = modules[r][c];
      if (cell === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = cell;
        runLen = 1;
      }

      windowBits = ((windowBits << 1) & 0x7ff) | (cell ? 1 : 0);
      if (r >= 10 && (windowBits === 0b00001011101 || windowBits === 0b10111010000)) {
        penalty += 40;
      }
    }
  }

  // Rule 2: 2x2 blocks of identical modules
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r][c];
      if (
        color === modules[r][c + 1] &&
        color === modules[r + 1][c] &&
        color === modules[r + 1][c + 1]
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark/light balance
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

export function encodeQrMatrix(text: string, ecLevel: QrEcLevel = 'M'): QrMatrix {
  if (!text) {
    throw new Error('QR payload must not be empty');
  }

  const payload = new TextEncoder().encode(text);
  const version = selectVersion(payload.length, ecLevel);
  const dataCodewords = buildDataCodewords(payload, version, ecLevel);
  const allCodewords = buildInterleavedCodewords(dataCodewords, version, ecLevel);

  const { modules: baseModules, isFunction } = drawFunctionPatterns(version, ecLevel);
  placeCodewords(baseModules, isFunction, allCodewords);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules: boolean[][] = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row, r) =>
      row.map((cell, c) => (!isFunction[r][c] && shouldFlipMask(mask, r, c) ? !cell : cell)),
    );
    drawFormatBits(candidate, isFunction, ecLevel, mask);
    const score = computePenaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  return {
    version,
    size: bestModules.length,
    ecLevel,
    mask: bestMask,
    modules: bestModules,
  };
}

export function renderQrSvg(text: string, options: QrSvgOptions = {}): string {
  const margin = options.margin ?? 4;
  const pixelSize = options.pixelSize ?? 260;
  const ecLevel = options.ecLevel ?? 'M';

  if (!Number.isInteger(margin) || margin < 4) {
    throw new Error('QR quiet zone margin must be an integer >= 4 modules');
  }
  if (!Number.isInteger(pixelSize) || pixelSize <= 0) {
    throw new Error('QR pixelSize must be a positive integer');
  }

  const matrix = encodeQrMatrix(text, ecLevel);
  const totalSize = matrix.size + margin * 2;
  const pathParts: string[] = [];

  for (let r = 0; r < matrix.size; r++) {
    for (let c = 0; c < matrix.size; c++) {
      if (matrix.modules[r][c]) {
        pathParts.push(`M${c + margin} ${r + margin}h1v1h-1z`);
      }
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalSize} ${totalSize}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges">`,
    '<rect width="100%" height="100%" fill="#ffffff"/>',
    `<path fill="#000000" shape-rendering="crispEdges" d="${pathParts.join('')}"/>`,
    '</svg>',
  ].join('');
}
