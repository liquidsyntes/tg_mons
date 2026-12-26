import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
  resolveRequestNiche: vi.fn(),
  getOverviewStats: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verifyBearerToken }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveRequestNiche }));
vi.mock('@/lib/metrics', () => ({ getOverviewStats: mocks.getOverviewStats }));
vi.mock('@/lib/cache', () => ({
  metricsCache: { get: mocks.cacheGet, set: mocks.cacheSet },
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: mocks.loggerError, warn: vi.fn(), info: vi.fn() },
}));

import { GET } from '../route';

const req = () => new NextRequest('http://localhost:4000/api/stats/overview');

describe('GET /api/stats/overview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 8, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValue({ userId: 8, nicheId: 3, niche: { id: 3 } });
    mocks.cacheGet.mockReturnValue(undefined);
    mocks.getOverviewStats.mockResolvedValue({ channels: [] });
  });

  it('returns 401 when unauthorized', async () => {
    mocks.verifyBearerToken.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });

    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(mocks.getOverviewStats).not.toHaveBeenCalled();
  });

  it('returns cached overview stats on hit', async () => {
    mocks.cacheGet.mockReturnValue({ channels: [{ id: 1 }] });

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ channels: [{ id: 1 }] });
    expect(mocks.cacheGet).toHaveBeenCalledWith('overview:8:3');
    expect(mocks.getOverviewStats).not.toHaveBeenCalled();
  });

  it('fetches and caches overview stats on miss for user and global sessions', async () => {
    const resUser = await GET(req());
    expect(resUser.status).toBe(200);
    expect(mocks.getOverviewStats).toHaveBeenCalledWith(8, 3);
    expect(mocks.cacheSet).toHaveBeenCalledWith('overview:8:3', { channels: [] });

    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    mocks.cacheGet.mockReturnValue(undefined);
    mocks.getOverviewStats.mockResolvedValue({ channels: [{ id: 2 }] });

    const resGlobal = await GET(req());
    expect(resGlobal.status).toBe(200);
    expect(mocks.getOverviewStats).toHaveBeenCalledWith();
    expect(mocks.cacheSet).toHaveBeenCalledWith('overview', { channels: [{ id: 2 }] });
  });

  it('returns 500 without leaking error details when getOverviewStats throws', async () => {
    mocks.getOverviewStats.mockRejectedValue(new Error('SELECT * FROM secret_table -- internal schema detail'));

    const res = await GET(req());
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'Внутренняя ошибка сервера' });
    expect(JSON.stringify(body)).not.toContain('SELECT');
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });
});
