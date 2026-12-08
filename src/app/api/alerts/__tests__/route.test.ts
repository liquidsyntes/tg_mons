import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), resolveNiche: vi.fn(), userFindUnique: vi.fn(), rules: vi.fn(), channels: vi.fn(), channel: vi.fn(),
  userChannels: vi.fn(), userChannelFirst: vi.fn(),
  existing: vi.fn(), create: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.auth }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveNiche }));
vi.mock('@/lib/prisma', () => ({ prisma: {
  alertRule: {
    findMany: mocks.rules, findFirst: mocks.existing, create: mocks.create,
    updateMany: mocks.updateMany, findUnique: mocks.findUnique, deleteMany: mocks.deleteMany,
  },
  channel: { findMany: mocks.channels, findUnique: mocks.channel },
  user: { findUnique: mocks.userFindUnique },
  userChannel: { findMany: mocks.userChannels, findFirst: mocks.userChannelFirst },
} }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
import { DELETE, GET, PATCH, POST } from '../route';

const url = 'http://localhost:4000/api/alerts';
function request(method: string, body?: object) {
  return new NextRequest(url, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
}

afterEach(() => vi.unstubAllEnvs());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ authorized: true });
  mocks.resolveNiche.mockImplementation(async (_req: unknown, userId: number | null) => ({
    userId,
    nicheId: userId !== null ? 2 : null,
    niche: userId !== null ? { id: 2, userId, name: 'Вторая ниша' } : null,
  }));
  mocks.userFindUnique.mockResolvedValue({ telegramChatId: '123456789' });
  mocks.rules.mockResolvedValue([]);
  mocks.channels.mockResolvedValue([]);
  mocks.userChannels.mockResolvedValue([]);
  mocks.userChannelFirst.mockResolvedValue({ id: 1 });
  mocks.channel.mockResolvedValue({ id: 3 });
  mocks.existing.mockResolvedValue(null);
  mocks.create.mockResolvedValue({ id: 10, channelId: null, metric: 'followers', operator: 'gt', threshold: 100 });
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.findUnique.mockResolvedValue({ id: 10, enabled: false });
  mocks.deleteMany.mockResolvedValue({ count: 1 });
});

describe('/api/alerts', () => {
  it('requires authorization for every method', async () => {
    mocks.auth.mockResolvedValue({ authorized: false, response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }) });
    expect((await GET(request('GET'))).status).toBe(401);
    expect((await POST(request('POST'))).status).toBe(401);
    expect((await PATCH(request('PATCH'))).status).toBe(401);
    expect((await DELETE(request('DELETE'))).status).toBe(401);
    expect(mocks.rules).not.toHaveBeenCalled();
  });

  it('lists rules, channels and supported metrics', async () => {
    const response = await GET(request('GET'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.metrics).toHaveLength(11);
    expect(body.metrics).toContainEqual({
      value: 'keyword',
      label: 'Упоминание ключевого слова',
      unit: 'фраза',
    });
    expect(body.metrics).toContainEqual({
      value: 'viralPostMultiplier',
      label: 'Виральный пост (множитель к медиане охвата)',
      unit: 'x',
    });
    expect(body.rules).toEqual([]);
    expect(typeof body.deliveryConfigured).toBe('boolean');
  });

  it('creates a validated global rule', async () => {
    const response = await POST(request('POST', { channelId: null, metric: 'followers', operator: 'gt', threshold: 100 }));
    expect(response.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith({ data: {
      channelId: null, metric: 'followers', operator: 'gt', threshold: 100, enabled: true,
    } });
    expect(mocks.channel).not.toHaveBeenCalled();
  });

  it('creates and normalizes a keyword rule without explicit operator or threshold', async () => {
    mocks.create.mockResolvedValueOnce({
      id: 11,
      channelId: 3,
      metric: 'keyword',
      operator: 'gt',
      threshold: 0,
      keywordQuery: 'Биткоин, тон',
      enabled: true,
    });
    const response = await POST(request('POST', {
      channelId: 3,
      metric: 'keyword',
      keywordQuery: '  Биткоин , тон , БИТКОИН ',
    }));
    expect(response.status).toBe(201);
    expect(mocks.existing).toHaveBeenCalledWith({
      where: {
        channelId: 3,
        metric: 'keyword',
        keywordQuery: 'Биткоин, тон',
      },
      select: { id: true },
    });
    expect(mocks.create).toHaveBeenCalledWith({
      data: {
        channelId: 3,
        metric: 'keyword',
        operator: 'gt',
        threshold: 0,
        keywordQuery: 'Биткоин, тон',
        enabled: true,
      },
    });
  });

  it('creates a viral post multiplier rule and rejects non-positive or lt thresholds', async () => {
    mocks.create.mockResolvedValueOnce({
      id: 12,
      channelId: null,
      metric: 'viralPostMultiplier',
      operator: 'gt',
      threshold: 2.5,
      enabled: true,
    });
    const response = await POST(request('POST', {
      channelId: null,
      metric: 'viralPostMultiplier',
      threshold: 2.5,
    }));
    expect(response.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith({
      data: {
        channelId: null,
        metric: 'viralPostMultiplier',
        operator: 'gt',
        threshold: 2.5,
        enabled: true,
      },
    });
    expect((await POST(request('POST', { metric: 'viralPostMultiplier', operator: 'lt', threshold: 2 }))).status).toBe(400);
    expect((await POST(request('POST', { metric: 'viralPostMultiplier', operator: 'gt', threshold: 0 }))).status).toBe(400);
  });

  it('rejects invalid input and unknown channels', async () => {
    expect((await POST(request('POST', { metric: 'unknown', operator: 'gt', threshold: 1 }))).status).toBe(400);
    expect((await POST(request('POST', { metric: 'followers', operator: 'eq', threshold: 1 }))).status).toBe(400);
    expect((await POST(request('POST', { metric: 'followers', operator: 'gt', threshold: '1' }))).status).toBe(400);
    expect((await POST(request('POST', { metric: 'keyword', keywordQuery: '   ,  ' }))).status).toBe(400);
    expect((await POST(request('POST', { metric: 'keyword', keywordQuery: 'x'.repeat(101) }))).status).toBe(400);
    mocks.channel.mockResolvedValue(null);
    expect((await POST(request('POST', { channelId: 999, metric: 'followers', operator: 'gt', threshold: 1 }))).status).toBe(404);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('rejects a duplicate rule', async () => {
    mocks.existing.mockResolvedValue({ id: 1 });
    expect((await POST(request('POST', { metric: 'followers', operator: 'gt', threshold: 100 }))).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('toggles and deletes a rule', async () => {
    expect((await PATCH(request('PATCH', { id: 10, enabled: false }))).status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 10 }, data: { enabled: false } });
    expect((await DELETE(request('DELETE', { id: 10 }))).status).toBe(200);
    expect(mocks.deleteMany).toHaveBeenCalledWith({ where: { id: 10 } });
  });

  it('isolates alert rule GET, POST, PATCH and DELETE by active user niche', async () => {
    mocks.auth.mockResolvedValue({ authorized: true, userId: 5, role: 'USER' });
    mocks.userChannels.mockResolvedValueOnce([
      { isActive: true, channel: { id: 3, title: 'Niche 2 Ch', username: 'n2', isActive: true } },
    ]);

    const getRes = await GET(request('GET'));
    expect(getRes.status).toBe(200);
    expect(mocks.rules).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 5, nicheId: 2 },
    }));
    expect(mocks.userChannels).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 5, nicheId: 2 },
    }));

    const postRes = await POST(request('POST', { channelId: 3, metric: 'followers', operator: 'gt', threshold: 200 }));
    expect(postRes.status).toBe(201);
    expect(mocks.userChannelFirst).toHaveBeenCalledWith({
      where: { userId: 5, nicheId: 2, channelId: 3 },
      select: { id: true },
    });
    expect(mocks.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 5, nicheId: 2, channelId: 3 }),
    });

    mocks.userChannelFirst.mockResolvedValueOnce(null);
    expect((await POST(request('POST', { channelId: 99, metric: 'followers', operator: 'gt', threshold: 200 }))).status).toBe(404);

    expect((await PATCH(request('PATCH', { id: 10, enabled: true }))).status).toBe(200);
    expect(mocks.updateMany).toHaveBeenLastCalledWith({
      where: { id: 10, userId: 5, nicheId: 2 },
      data: { enabled: true },
    });

    expect((await DELETE(request('DELETE', { id: 10 }))).status).toBe(200);
    expect(mocks.deleteMany).toHaveBeenLastCalledWith({
      where: { id: 10, userId: 5, nicheId: 2 },
    });
  });

  it('computes deliveryConfigured from user.telegramChatId for USER role regardless of global TELEGRAM_CHAT_ID', async () => {
    mocks.auth.mockResolvedValue({ authorized: true, userId: 5, role: 'USER' });

    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_CHAT_ID', '');
    mocks.userFindUnique.mockResolvedValueOnce({ telegramChatId: ' 555111 ' });
    const configuredRes = await GET(request('GET'));
    expect(configuredRes.status).toBe(200);
    expect((await configuredRes.json()).deliveryConfigured).toBe(true);
    expect(mocks.userFindUnique).toHaveBeenCalledWith({
      where: { id: 5 },
      select: { telegramChatId: true },
    });

    vi.stubEnv('TELEGRAM_CHAT_ID', 'global-admin-chat');
    mocks.userFindUnique.mockResolvedValueOnce({ telegramChatId: null });
    const unlinkedRes = await GET(request('GET'));
    expect((await unlinkedRes.json()).deliveryConfigured).toBe(false);

    mocks.userFindUnique.mockResolvedValueOnce({ telegramChatId: 'invalid chat' });
    mocks.resolveNiche.mockResolvedValueOnce({ userId: 5, nicheId: null, niche: null });
    const noNicheInvalidRes = await GET(request('GET'));
    expect((await noNicheInvalidRes.json()).deliveryConfigured).toBe(false);

    vi.stubEnv('TELEGRAM_BOT_TOKEN', '');
    mocks.userFindUnique.mockResolvedValueOnce({ telegramChatId: '555111' });
    const noTokenRes = await GET(request('GET'));
    expect((await noTokenRes.json()).deliveryConfigured).toBe(false);
  });

  it('computes deliveryConfigured from TELEGRAM_CHAT_ID for master session without userId', async () => {
    mocks.auth.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });

    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bot-token');
    vi.stubEnv('TELEGRAM_CHAT_ID', 'global-admin-chat');
    expect((await (await GET(request('GET'))).json()).deliveryConfigured).toBe(true);

    vi.stubEnv('TELEGRAM_CHAT_ID', '');
    expect((await (await GET(request('GET'))).json()).deliveryConfigured).toBe(false);
    expect(mocks.userFindUnique).not.toHaveBeenCalled();
  });
});
