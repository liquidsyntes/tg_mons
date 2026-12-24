import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyAuth: vi.fn(),
  findUnique: vi.fn(),
  create: vi.fn(),
  upsert: vi.fn(),
  readForUpdate: vi.fn(),
  invalidate: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verifyAuth }));
vi.mock('@/lib/prisma', () => {
  const tx = { $queryRaw: mocks.readForUpdate, systemSetting: { upsert: mocks.upsert } };
  return { prisma: {
    systemSetting: { findUnique: mocks.findUnique, create: mocks.create },
    $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx),
  } };
});
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.error, warn: mocks.warn } }));
vi.mock('@/lib/ai-config', async original => ({
  ...await original<typeof import('@/lib/ai-config')>(),
  invalidateAiConfigCache: mocks.invalidate,
}));

import { decryptAiToken, encryptAiToken } from '@/lib/ai-config';
import { GET, POST } from '../route';

const url = 'http://localhost:4000/api/settings';
const saved = { id: 'global', aiProvider: 'openrouter', aiModel: 'saved-model', aiToken: 'private-secret',
  digestEnabled: false, digestHour: 9, lastDigestAt: null };
function post(body: Record<string, unknown>) {
  return POST(new NextRequest(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
}

describe('/api/settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('COLLECT_API_TOKEN', 'test-collect-secret');
    vi.stubEnv('OPENROUTER_API_KEY', undefined);
    mocks.verifyAuth.mockResolvedValue({ authorized: true, userId: 1, role: 'ADMIN' });
    mocks.findUnique.mockResolvedValue(saved);
    mocks.readForUpdate.mockResolvedValue([{ aiToken: encryptAiToken(saved.aiToken) }]);
    mocks.upsert.mockImplementation(async ({ update }: { update: Partial<typeof saved> }) => ({ ...saved, ...update }));
  });
  afterEach(() => vi.unstubAllEnvs());

  it('does not read or save settings without authorization', async () => {
    mocks.verifyAuth.mockResolvedValue({ authorized: false, response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }) });
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect((await post({ aiModel: 'new-model' })).status).toBe(401);
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('never returns the stored token in GET or POST', async () => {
    const getResponse = await GET(new NextRequest(url));
    const postResponse = await post({ aiModel: 'new-model' });
    for (const response of [getResponse, postResponse]) {
      const text = await response.text();
      expect(text).not.toContain('private-secret');
      const body = JSON.parse(text);
      expect(body.settings).not.toHaveProperty('aiToken');
      expect(body.settings).toMatchObject({ hasToken: true, tokenPreview: '...cret', tokenSource: 'saved' });
    }
  });

  it('reports the environment fallback without exposing it', async () => {
    process.env.OPENROUTER_API_KEY = 'environment-secret';
    mocks.findUnique.mockResolvedValue({ ...saved, aiToken: null });
    mocks.verifyAuth.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    const response = await GET(new NextRequest(url, { headers: { Authorization: 'Bearer test-collect-token' } }));
    const text = await response.text();
    expect(text).not.toContain('environment-secret');
    expect(JSON.parse(text).settings).toMatchObject({ hasToken: true, tokenSource: 'environment', tokenPreview: '...cret' });
  });

  it.each([
    { storedToken: 'test-stored-token', environmentToken: undefined, hasToken: true },
    { storedToken: null, environmentToken: 'test-environment-token', hasToken: true },
    { storedToken: ' ', environmentToken: ' ', hasToken: false },
  ])('only exposes safe AI settings to USER (hasToken=$hasToken)', async ({ storedToken, environmentToken, hasToken }) => {
    if (environmentToken !== undefined) process.env.OPENROUTER_API_KEY = environmentToken;
    mocks.verifyAuth.mockResolvedValue({ authorized: true, userId: 2, role: 'USER' });
    mocks.findUnique.mockResolvedValue({ ...saved, aiToken: storedToken, digestEnabled: true, lastDigestAt: new Date() });

    const response = await GET(new NextRequest(url));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ settings: { aiProvider: 'openrouter', aiModel: 'saved-model', hasToken } });
  });

  it('preserves the token for model-only, empty, and masked submissions', async () => {
    for (const aiToken of [undefined, '', 'sk-or-...cret', '***']) {
      await post({ aiModel: 'new-model', ...(aiToken === undefined ? {} : { aiToken }) });
      expect(mocks.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: { aiModel: 'new-model' } }));
    }
    expect(mocks.invalidate).toHaveBeenCalledTimes(4);
  });

  it('encrypts a legacy key on the next save even when only a masked preview is submitted', async () => {
    mocks.readForUpdate.mockResolvedValue([{ aiToken: saved.aiToken }]);
    const response = await post({ aiToken: '...cret', aiModel: 'new-model' });
    const { update } = mocks.upsert.mock.calls[0][0];
    expect(update.aiToken).toMatch(/^enc:v1:/);
    expect(decryptAiToken(update.aiToken)).toBe(saved.aiToken);
    expect((await response.json()).settings).toMatchObject({ tokenSource: 'saved', tokenPreview: '...cret' });
  });

  it('leaves damaged ciphertext untouched on unrelated saves and uses the environment if available', async () => {
    const damaged = { ...saved, aiToken: 'enc:v1:invalid' };
    mocks.findUnique.mockResolvedValue(damaged);
    mocks.readForUpdate.mockResolvedValue([damaged]);
    mocks.upsert.mockResolvedValue(damaged);
    const get = await GET(new NextRequest(url));
    expect(get.status).toBe(200);
    expect((await get.json()).settings).toMatchObject({ hasToken: false, tokenSource: null, tokenPreview: null });
    vi.stubEnv('OPENROUTER_API_KEY', 'test-fallback');
    for (const response of [await GET(new NextRequest(url)), await post({ digestHour: 8 })]) {
      expect(response.status).toBe(200);
      expect((await response.json()).settings).toMatchObject({ hasToken: true, tokenSource: 'environment', tokenPreview: '...back' });
    }
    expect(mocks.upsert.mock.calls[0][0].update).not.toHaveProperty('aiToken');
  });

  it('explicitly clears the saved token and invalidates the cache', async () => {
    await post({ clearToken: true });
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { aiToken: null } }));
    expect(mocks.invalidate).toHaveBeenCalledOnce();
  });

  it('encrypts both upsert paths and returns only the saved preview to ADMIN', async () => {
    const token = 'sk-or-synthetic-replacement';
    const response = await post({ aiToken: token });
    expect(response.status).toBe(200);
    const { create, update } = mocks.upsert.mock.calls[0][0];
    expect(update.aiToken).toMatch(/^enc:v1:/);
    expect(create.aiToken).toBe(update.aiToken);
    expect(JSON.stringify({ create, update })).not.toContain(token);
    expect(decryptAiToken(update.aiToken)).toBe(token);
    mocks.findUnique.mockResolvedValue({ ...saved, aiToken: update.aiToken });
    for (const result of [response, await GET(new NextRequest(url))]) {
      const text = await result.text();
      expect(text).not.toContain(token);
      expect(text).not.toContain(update.aiToken);
      expect(JSON.parse(text).settings).toMatchObject({ hasToken: true, tokenPreview: 'sk-or-...ment', tokenSource: 'saved' });
    }
    mocks.verifyAuth.mockResolvedValue({ authorized: true, userId: 2, role: 'USER' });
    expect(await (await GET(new NextRequest(url))).json()).toEqual({
      settings: { aiProvider: 'openrouter', aiModel: 'saved-model', hasToken: true },
    });
  });

  it('never writes plaintext if encryption is unavailable or logs raw errors', async () => {
    vi.stubEnv('COLLECT_API_TOKEN', undefined);
    expect((await post({ aiToken: 'synthetic-replacement' })).status).toBe(500);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith('POST /api/settings failed');
  });

  it('rejects invalid provider or conflicting clear request', async () => {
    expect((await post({ aiProvider: 'unsupported' })).status).toBe(400);
    expect((await post({ clearToken: true, aiToken: 'new-secret' })).status).toBe(400);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('saves valid digest settings without changing the token', async () => {
    const response = await post({ digestEnabled: true, digestHour: 0 });
    expect(response.status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: { digestEnabled: true, digestHour: 0 },
      create: expect.objectContaining({ digestEnabled: true, digestHour: 0 }),
    }));
  });

  it.each([null, '9', -1, 24, 1.5, true])('rejects invalid digest hour %s', async digestHour => {
    const response = await post({ digestHour });
    expect(response.status).toBe(400);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('rejects non-boolean digest enabled and user writes', async () => {
    expect((await post({ digestEnabled: 'true' })).status).toBe(400);
    mocks.verifyAuth.mockResolvedValue({ authorized: true, role: 'USER' });
    expect((await post({ digestEnabled: true })).status).toBe(403);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
