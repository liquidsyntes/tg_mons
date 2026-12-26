import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
  resolveRequestNiche: vi.fn(),
  getBestTimeRecommendation: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verifyBearerToken }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveRequestNiche }));
vi.mock('@/lib/metrics', () => ({ getBestTimeRecommendation: mocks.getBestTimeRecommendation }));
vi.mock('@/lib/cache', () => ({
  bestTimeCache: { get: mocks.cacheGet, set: mocks.cacheSet },
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: mocks.loggerError, warn: vi.fn(), info: vi.fn() },
}));

import { GET } from '../route';

const req = () => new NextRequest('http://localhost:4000/api/stats/best-time');

describe('GET /api/stats/best-time', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 12, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValue({ userId: 12, nicheId: 4, niche: { id: 4 } });
    mocks.cacheGet.mockReturnValue(undefined);
    mocks.getBestTimeRecommendation.mockResolvedValue({ bestHourUtc: 15, slots: [] });
  });

  it('returns 401 when unauthorized', async () => {
    mocks.verifyBearerToken.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });

    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(mocks.getBestTimeRecommendation).not.toHaveBeenCalled();
  });

  it('returns cached recommendation on cache hit using user-scoped key', async () => {
    const cachedValue = { bestHourUtc: 10, slots: [{ hour: 10, score: 95 }] };
    mocks.cacheGet.mockReturnValue(cachedValue);

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(cachedValue);
    expect(mocks.cacheGet).toHaveBeenCalledWith('best-time:12:4');
    expect(mocks.getBestTimeRecommendation).not.toHaveBeenCalled();
  });

  it('fetches and caches recommendation on cache miss for user and global sessions', async () => {
    const resUser = await GET(req());
    expect(resUser.status).toBe(200);
    expect(mocks.getBestTimeRecommendation).toHaveBeenCalledWith(12, 4);
    expect(mocks.cacheSet).toHaveBeenCalledWith('best-time:12:4', { bestHourUtc: 15, slots: [] });

    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    mocks.cacheGet.mockReturnValue(undefined);
    mocks.getBestTimeRecommendation.mockResolvedValue({ bestHourUtc: 18, slots: [] });

    const resGlobal = await GET(req());
    expect(resGlobal.status).toBe(200);
    expect(mocks.getBestTimeRecommendation).toHaveBeenCalledWith();
    expect(mocks.cacheSet).toHaveBeenCalledWith('best-time', { bestHourUtc: 18, slots: [] });
  });

  it('returns 500 without leaking error details when recommendation calculation fails', async () => {
    mocks.getBestTimeRecommendation.mockRejectedValue(new Error('SELECT * FROM secret_table -- internal schema detail'));

    const res = await GET(req());
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'Внутренняя ошибка сервера' });
    expect(JSON.stringify(body)).not.toContain('SELECT');
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });
});
