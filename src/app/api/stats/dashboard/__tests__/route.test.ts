import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
  resolveRequestNiche: vi.fn(),
  getDashboardStats: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verifyBearerToken }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveRequestNiche }));
vi.mock('@/lib/dashboard', () => ({ getDashboardStats: mocks.getDashboardStats }));
vi.mock('@/lib/cache', () => ({
  metricsCache: { get: mocks.cacheGet, set: mocks.cacheSet },
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: mocks.loggerError, warn: vi.fn(), info: vi.fn() },
}));

import { GET } from '../route';

const req = () => new NextRequest('http://localhost:4000/api/stats/dashboard');

describe('GET /api/stats/dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 3, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValue({ userId: 3, nicheId: 9, niche: { id: 9 } });
    mocks.cacheGet.mockReturnValue(undefined);
    mocks.getDashboardStats.mockResolvedValue({ totalChannels: 4 });
  });

  it('returns 401 when unauthorized', async () => {
    mocks.verifyBearerToken.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });

    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(mocks.getDashboardStats).not.toHaveBeenCalled();
  });

  it('returns cached dashboard stats on cache hit', async () => {
    mocks.cacheGet.mockReturnValue({ totalChannels: 9 });

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ totalChannels: 9 });
    expect(mocks.cacheGet).toHaveBeenCalledWith('dashboard:3:9');
    expect(mocks.getDashboardStats).not.toHaveBeenCalled();
  });

  it('computes and caches dashboard stats for user and global session', async () => {
    const resUser = await GET(req());
    expect(resUser.status).toBe(200);
    expect(mocks.getDashboardStats).toHaveBeenCalledWith(3, 9);
    expect(mocks.cacheSet).toHaveBeenCalledWith('dashboard:3:9', { totalChannels: 4 });

    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    mocks.cacheGet.mockReturnValue(undefined);
    mocks.getDashboardStats.mockResolvedValue({ totalChannels: 18 });

    const resGlobal = await GET(req());
    expect(resGlobal.status).toBe(200);
    expect(mocks.getDashboardStats).toHaveBeenCalledWith();
    expect(mocks.cacheSet).toHaveBeenCalledWith('dashboard', { totalChannels: 18 });
  });

  it('uses sentinel cache key -1 when user has no active niche', async () => {
    mocks.resolveRequestNiche.mockResolvedValue({ userId: 3, nicheId: null, niche: null });

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(mocks.cacheGet).toHaveBeenCalledWith('dashboard:3:-1');
    expect(mocks.getDashboardStats).toHaveBeenCalledWith(3, -1);
    expect(mocks.cacheSet).toHaveBeenCalledWith('dashboard:3:-1', { totalChannels: 4 });
  });

  it('returns 500 without leaking error details when getDashboardStats fails', async () => {
    mocks.getDashboardStats.mockRejectedValue(new Error('SELECT * FROM secret_table -- internal schema detail'));

    const res = await GET(req());
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'Внутренняя ошибка сервера' });
    expect(JSON.stringify(body)).not.toContain('SELECT');
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });
});
