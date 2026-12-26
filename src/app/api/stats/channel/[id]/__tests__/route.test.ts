import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
  resolveRequestNiche: vi.fn(),
  userChannelFindUnique: vi.fn(),
  userChannelFindFirst: vi.fn(),
  getChannelDetailStats: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verifyBearerToken }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveRequestNiche }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    userChannel: {
      findUnique: mocks.userChannelFindUnique,
      findFirst: mocks.userChannelFindFirst,
    },
  },
}));
vi.mock('@/lib/metrics', () => ({
  getChannelDetailStats: mocks.getChannelDetailStats,
  parseStatsPeriod: (raw: string | null) => (raw === '24h' || raw === '30d' ? raw : '7d'),
}));
vi.mock('@/lib/cache', () => ({
  metricsCache: { get: mocks.cacheGet, set: mocks.cacheSet },
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: mocks.loggerError, warn: vi.fn(), info: vi.fn() },
}));

import { GET } from '../route';

describe('GET /api/stats/channel/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 5, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValue({
      userId: 5,
      nicheId: 2,
      niche: { id: 2, name: 'Кофейни' },
    });
    mocks.userChannelFindUnique.mockResolvedValue({ userId: 5 });
    mocks.userChannelFindFirst.mockResolvedValue(null);
    mocks.cacheGet.mockReturnValue(undefined);
    mocks.getChannelDetailStats.mockResolvedValue({ channel: { id: 9, title: 'Demo' } });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns 401 when request is unauthorized', async () => {
    mocks.verifyBearerToken.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });

    const req = new NextRequest('http://localhost:4000/api/stats/channel/9');
    const res = await GET(req, { params: Promise.resolve({ id: '9' }) });
    expect(res.status).toBe(401);
    expect(mocks.getChannelDetailStats).not.toHaveBeenCalled();
  });

  it('does not escalate duplicate session cookie to global admin', async () => {
    vi.stubEnv('COLLECT_API_TOKEN', 'unit-test-access-key');
    const actualAuth = await vi.importActual<typeof import('@/lib/auth')>('@/lib/auth');
    mocks.verifyBearerToken.mockImplementationOnce((req: NextRequest) => actualAuth.verifyBearerToken(req));
    const userCookie = await actualAuth.createSessionCookieValue({ userId: 5, role: 'USER' });

    const req = new NextRequest('http://localhost:4000/api/stats/channel/9?period=7d', {
      headers: {
        Cookie: `${actualAuth.SESSION_COOKIE_NAME}=invalid; ${actualAuth.SESSION_COOKIE_NAME}=${userCookie}`,
      },
    });
    const res = await GET(req, { params: Promise.resolve({ id: '9' }) });
    expect(res.status).toBe(200);
    expect(mocks.getChannelDetailStats).toHaveBeenCalledWith(9, '7d', 5, 2, 'Кофейни');
  });

  it.each(['abc', '0', '-1', '12abc', '9999999999999'])(
    'returns 400 for invalid channel id (%s)',
    async (badId) => {
      const req = new NextRequest(`http://localhost:4000/api/stats/channel/${badId}`);
      const res = await GET(req, { params: Promise.resolve({ id: badId }) });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Некорректный ID канала' });
      expect(mocks.getChannelDetailStats).not.toHaveBeenCalled();
    },
  );

  it('returns cached stats when available in metricsCache', async () => {
    const cached = { channel: { id: 9, title: 'Cached' } };
    mocks.cacheGet.mockReturnValue(cached);

    const req = new NextRequest('http://localhost:4000/api/stats/channel/9?period=30d');
    const res = await GET(req, { params: Promise.resolve({ id: '9' }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(cached);
    expect(mocks.cacheGet).toHaveBeenCalledWith('channel:5:2:9:30d');
    expect(mocks.getChannelDetailStats).not.toHaveBeenCalled();
  });

  it('returns 404 when getChannelDetailStats resolves to null', async () => {
    mocks.getChannelDetailStats.mockResolvedValue(null);

    const req = new NextRequest('http://localhost:4000/api/stats/channel/99?period=7d');
    const res = await GET(req, { params: Promise.resolve({ id: '99' }) });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Канал не найден' });
    expect(mocks.cacheSet).not.toHaveBeenCalled();
  });

  it('computes and caches detail stats on cache miss for user and global sessions', async () => {
    const req = new NextRequest('http://localhost:4000/api/stats/channel/9?period=24h');
    const res = await GET(req, { params: Promise.resolve({ id: '9' }) });
    expect(res.status).toBe(200);
    expect(mocks.getChannelDetailStats).toHaveBeenCalledWith(9, '24h', 5, 2, 'Кофейни');
    expect(mocks.cacheSet).toHaveBeenCalledWith('channel:5:2:9:24h', { channel: { id: 9, title: 'Demo' } });

    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    mocks.cacheGet.mockReturnValue(undefined);
    mocks.getChannelDetailStats.mockResolvedValue({ channel: { id: 9, title: 'Global' } });

    const resGlobal = await GET(new NextRequest('http://localhost:4000/api/stats/channel/9'), {
      params: Promise.resolve({ id: '9' }),
    });
    expect(resGlobal.status).toBe(200);
    expect(mocks.getChannelDetailStats).toHaveBeenCalledWith(9, '7d');
    expect(mocks.cacheSet).toHaveBeenCalledWith('channel:9:7d', { channel: { id: 9, title: 'Global' } });
  });

  it('falls back to another non-archived user niche when channel is absent in active niche', async () => {
    mocks.userChannelFindUnique.mockResolvedValue(null);
    mocks.userChannelFindFirst.mockResolvedValue({
      userId: 5,
      channelId: 9,
      userNiche: { id: 7, name: 'БДСМ', isArchived: false },
    });

    const req = new NextRequest('http://localhost:4000/api/stats/channel/9?period=7d');
    const res = await GET(req, { params: Promise.resolve({ id: '9' }) });
    expect(res.status).toBe(200);
    expect(mocks.cacheGet).toHaveBeenCalledWith('channel:5:7:9:7d');
    expect(mocks.getChannelDetailStats).toHaveBeenCalledWith(9, '7d', 5, 7, 'БДСМ');
  });

  it('returns 500 without leaking error details on unexpected errors', async () => {
    mocks.getChannelDetailStats.mockRejectedValue(new Error('SELECT * FROM secret_table -- internal schema detail'));

    const req = new NextRequest('http://localhost:4000/api/stats/channel/9');
    const res = await GET(req, { params: Promise.resolve({ id: '9' }) });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'Внутренняя ошибка сервера' });
    expect(JSON.stringify(body)).not.toContain('SELECT');
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });
});
