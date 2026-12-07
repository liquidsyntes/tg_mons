import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
  resolveRequestNiche: vi.fn(),
  aiReportFindFirst: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verifyBearerToken }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveRequestNiche }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    aiReport: { findFirst: mocks.aiReportFindFirst },
  },
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: mocks.loggerError, warn: vi.fn(), info: vi.fn() },
}));

import { GET } from '../route';

const req = () => new NextRequest('http://localhost:4000/api/stats/trends');

describe('GET /api/stats/trends', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 4, role: 'USER' });
    mocks.resolveRequestNiche.mockImplementation(async (_req: unknown, userId: number | null) => ({
      userId,
      nicheId: userId !== null ? 1 : null,
      niche: userId !== null ? { id: 1, userId, name: 'Основная ниша' } : null,
    }));
    mocks.aiReportFindFirst.mockResolvedValue(null);
  });

  it('returns 401 when unauthorized', async () => {
    mocks.verifyBearerToken.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });

    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(mocks.aiReportFindFirst).not.toHaveBeenCalled();
  });

  it('returns null when no saved trend report exists in active niche', async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toBeNull();
    expect(mocks.aiReportFindFirst).toHaveBeenCalledWith({
      where: { type: 'trend', userId: 4, nicheId: 1 },
      orderBy: { createdAt: 'desc' },
    });

    mocks.resolveRequestNiche.mockResolvedValueOnce({ userId: 4, nicheId: null, niche: null });
    const noNicheRes = await GET(req());
    expect(noNicheRes.status).toBe(200);
    expect(await noNicheRes.json()).toBeNull();
  });

  it('returns null on malformed JSON or invalid report shape', async () => {
    mocks.aiReportFindFirst.mockResolvedValueOnce({ id: 1, content: '{bad-json', createdAt: new Date() });
    const badJsonRes = await GET(req());
    expect(badJsonRes.status).toBe(200);
    expect(await badJsonRes.json()).toBeNull();

    mocks.aiReportFindFirst.mockResolvedValueOnce({ id: 2, content: '{"trends":"invalid"}', createdAt: new Date() });
    const badShapeRes = await GET(req());
    expect(badShapeRes.status).toBe(200);
    expect(await badShapeRes.json()).toBeNull();
    expect(mocks.loggerError).toHaveBeenCalledTimes(2);
  });

  it('returns parsed trend report when valid and omits userId filter for global session', async () => {
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    const createdAt = new Date('2026-11-20T08:00:00.000Z');
    mocks.aiReportFindFirst.mockResolvedValue({
      id: 3,
      createdAt,
      content: JSON.stringify({ trends: [{ topic: 'AI' }] }),
    });

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(mocks.aiReportFindFirst).toHaveBeenCalledWith({
      where: { type: 'trend' },
      orderBy: { createdAt: 'desc' },
    });
    expect(await res.json()).toEqual({
      createdAt: createdAt.toISOString(),
      data: { trends: [{ topic: 'AI' }] },
    });
  });

  it('returns 500 when database query fails', async () => {
    mocks.aiReportFindFirst.mockRejectedValue(new Error('db down'));

    const res = await GET(req());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to fetch trends' });
  });
});
