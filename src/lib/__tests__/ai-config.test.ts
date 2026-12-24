import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptAiToken, encryptAiToken, getAiConfig, invalidateAiConfigCache } from '../ai-config';

const mocks = vi.hoisted(() => ({ findUnique: vi.fn(), warn: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { systemSetting: { findUnique: mocks.findUnique } } }));
vi.mock('@/lib/logger', () => ({ logger: { warn: mocks.warn } }));

const token = 'sk-or-synthetic-credential';

describe('stored AI token', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateAiConfigCache();
    vi.stubEnv('COLLECT_API_TOKEN', 'test-collect-secret');
    vi.stubEnv('OPENROUTER_API_KEY', 'test-environment-key');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('uses a fresh IV, a 16-byte tag and unpadded base64url for each encryption', () => {
    const stored = encryptAiToken(token);
    expect(stored).toMatch(/^enc:v1:[\w-]{16}\.[\w-]{22}\.[\w-]+$/);
    expect(stored).not.toContain(token);
    expect(stored.split('.')[0]).not.toBe(encryptAiToken(token).split('.')[0]);
    expect(decryptAiToken(stored)).toBe(token);
  });

  it('reads empty and legacy values without requiring encryption credentials', () => {
    vi.stubEnv('COLLECT_API_TOKEN', undefined);
    for (const empty of [undefined, null, '']) expect(decryptAiToken(empty)).toBeNull();
    expect(decryptAiToken(token)).toBe(token);
    expect(mocks.warn).not.toHaveBeenCalled();
    expect(() => encryptAiToken(token)).toThrow('COLLECT_API_TOKEN');
  });

  it('rejects malformed encodings and unauthenticated data with a fixed warning', () => {
    const stored = encryptAiToken(token);
    const [prefixAndIv, tag, data] = stored.split('.');
    const modified = (data[0] === 'A' ? 'B' : 'A') + data.slice(1);
    for (const invalid of [
      'enc:v1:', 'enc:v1:invalid', stored + '.', stored + '!', prefixAndIv + '..' + data,
      `${prefixAndIv}.${tag.slice(0, 16)}.${data}`, `${prefixAndIv}.${tag}.${modified}`,
    ]) {
      expect(decryptAiToken(invalid)).toBeNull();
      expect(mocks.warn).toHaveBeenCalledExactlyOnceWith('Could not decrypt saved AI token');
      mocks.warn.mockClear();
    }
  });

  it('prefers the stored key and keeps the configured model when the secret changes', async () => {
    mocks.findUnique.mockResolvedValue({ aiToken: encryptAiToken(token), aiModel: 'saved-model' });
    expect(await getAiConfig()).toEqual({ apiKey: token, model: 'saved-model' });
    vi.stubEnv('COLLECT_API_TOKEN', 'rotated-test-secret');
    invalidateAiConfigCache();
    expect(await getAiConfig()).toEqual({ apiKey: 'test-environment-key', model: 'saved-model' });
    expect(mocks.warn).toHaveBeenCalledExactlyOnceWith('Could not decrypt saved AI token');
    vi.stubEnv('OPENROUTER_API_KEY', undefined);
    invalidateAiConfigCache();
    expect((await getAiConfig()).apiKey).toBeNull();
  });

  it('reads a legacy key without changing the database', async () => {
    mocks.findUnique.mockResolvedValue({ aiToken: '  ' + token + '  ', aiModel: 'saved-model' });
    expect((await getAiConfig()).apiKey).toBe(token);
  });
});
