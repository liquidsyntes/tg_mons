import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
  listUserNichesWithSummary: vi.fn(),
  resolveRequestNiche: vi.fn(),
  isNicheNameTaken: vi.fn(),
  countNiches: vi.fn(),
  createNiche: vi.fn(),
  updateUser: vi.fn(),
  invalidate: vi.fn(),
}));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return {
    ...actual,
    verifyBearerToken: mocks.verifyBearerToken,
  };
});

vi.mock('@/lib/user-niches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/user-niches')>();
  return {
    ...actual,
    listUserNichesWithSummary: mocks.listUserNichesWithSummary,
    resolveRequestNiche: mocks.resolveRequestNiche,
    isNicheNameTaken: mocks.isNicheNameTaken,
  };
});

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        userNiche: { count: mocks.countNiches, create: mocks.createNiche },
        user: { update: mocks.updateUser },
      }),
  },
}));

vi.mock('@/lib/cache', () => ({
  metricsCache: { invalidate: mocks.invalidate },
  bestTimeCache: { invalidate: mocks.invalidate },
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { ACTIVE_NICHE_COOKIE_NAME } from '@/lib/user-niches';
import { GET, POST } from '../route';

function postReq(body: unknown) {
  return new NextRequest('http://localhost:4000/api/niches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('/api/niches', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.listUserNichesWithSummary.mockResolvedValue([{ id: 1, name: 'Кофейни' }]);
    mocks.resolveRequestNiche.mockResolvedValue({ userId: 7, nicheId: 1, niche: { id: 1 } });
    mocks.isNicheNameTaken.mockResolvedValue(false);
    mocks.countNiches.mockResolvedValue(1);
    mocks.createNiche.mockResolvedValue({
      id: 12,
      userId: 7,
      name: 'БДСМ',
      description: 'Тематические каналы',
      color: 'violet',
      defaultCpmCategory: 'entertainment',
      sortOrder: 1,
      isArchived: false,
      createdAt: new Date('2026-12-04T06:00:00Z'),
      updatedAt: new Date('2026-12-04T06:00:00Z'),
    });
    mocks.updateUser.mockResolvedValue({});
  });

  it('rejects unauthenticated requests', async () => {
    mocks.verifyBearerToken.mockResolvedValue({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });
    const res = await GET(new NextRequest('http://localhost:4000/api/niches'));
    expect(res.status).toBe(401);
  });

  it('returns master mode payload when userId is null and niche list for user accounts', async () => {
    mocks.verifyBearerToken.mockResolvedValueOnce({ authorized: true, userId: null, role: 'ADMIN' });
    const masterRes = await GET(new NextRequest('http://localhost:4000/api/niches'));
    expect(masterRes.status).toBe(200);
    expect(await masterRes.json()).toEqual({ niches: [], activeNicheId: null, isMasterMode: true });

    const userRes = await GET(new NextRequest('http://localhost:4000/api/niches'));
    expect(userRes.status).toBe(200);
    expect(await userRes.json()).toEqual({
      niches: [{ id: 1, name: 'Кофейни' }],
      activeNicheId: 1,
      isMasterMode: false,
    });
  });

  it('creates a niche, activates it in user + cookie, and invalidates cache', async () => {
    const res = await POST(
      postReq({
        name: '  БДСМ ',
        description: 'Тематические каналы',
        color: 'violet',
        defaultCpmCategory: 'entertainment',
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.activeNicheId).toBe(12);
    expect(body.niche).toMatchObject({
      id: 12,
      name: 'БДСМ',
      color: 'violet',
      defaultCpmCategory: 'entertainment',
      totalChannels: 0,
    });
    expect(mocks.updateUser).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { activeNicheId: 12 },
    });
    expect(res.headers.get('set-cookie')).toContain(`${ACTIVE_NICHE_COOKIE_NAME}=12`);
    expect(mocks.invalidate).toHaveBeenCalledTimes(2);
  });

  it('validates input and prevents duplicate niche names per user', async () => {
    expect((await POST(postReq({ name: '   ' }))).status).toBe(400);
    expect((await POST(postReq({ name: 'Test', color: 'neon' }))).status).toBe(400);
    expect((await POST(postReq({ name: 'Test', defaultCpmCategory: 'unknown' }))).status).toBe(400);

    mocks.isNicheNameTaken.mockResolvedValueOnce(true);
    const dup = await POST(postReq({ name: 'Кофейни' }));
    expect(dup.status).toBe(409);
    expect(mocks.createNiche).not.toHaveBeenCalled();
  });
});
