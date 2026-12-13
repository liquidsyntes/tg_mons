import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
  nicheFindFirst: vi.fn(),
  nicheUpdate: vi.fn(),
  nicheDelete: vi.fn(),
  userChannelFindMany: vi.fn(),
  channelUpdateMany: vi.fn(),
  userFindUnique: vi.fn(),
  userUpdate: vi.fn(),
  isNicheNameTaken: vi.fn(),
  listUserNichesWithSummary: vi.fn(),
  invalidate: vi.fn(),
}));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return { ...actual, verifyBearerToken: mocks.verifyBearerToken };
});

vi.mock('@/lib/user-niches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/user-niches')>();
  return {
    ...actual,
    isNicheNameTaken: mocks.isNicheNameTaken,
    listUserNichesWithSummary: mocks.listUserNichesWithSummary,
  };
});

vi.mock('@/lib/prisma', () => ({
  prisma: {
    userNiche: {
      findFirst: mocks.nicheFindFirst,
      update: mocks.nicheUpdate,
      delete: mocks.nicheDelete,
    },
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        userChannel: { findMany: mocks.userChannelFindMany },
        userNiche: { delete: mocks.nicheDelete, findFirst: mocks.nicheFindFirst },
        channel: { updateMany: mocks.channelUpdateMany },
        user: { findUnique: mocks.userFindUnique, update: mocks.userUpdate },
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
import { DELETE, PATCH } from '../route';

const ctx = (id = '4') => ({ params: Promise.resolve({ id }) });

function deleteRequest(cookie?: string): NextRequest {
  return new NextRequest('http://localhost:4000/api/niches/4', {
    method: 'DELETE',
    headers: cookie === undefined ? {} : { cookie: `${ACTIVE_NICHE_COOKIE_NAME}=${cookie}` },
  });
}

describe('/api/niches/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.nicheFindFirst.mockResolvedValue({ id: 4, userId: 7, name: 'Старая ниша' });
    mocks.isNicheNameTaken.mockResolvedValue(false);
    mocks.nicheUpdate.mockResolvedValue({
      id: 4,
      userId: 7,
      name: 'Кофейни',
      description: null,
      color: 'amber',
      defaultCpmCategory: 'business',
      sortOrder: 0,
      createdAt: new Date('2026-12-01T00:00:00Z'),
      updatedAt: new Date('2026-12-04T00:00:00Z'),
    });
    mocks.listUserNichesWithSummary.mockResolvedValue([{ id: 4, name: 'Кофейни', color: 'amber' }]);
    mocks.userChannelFindMany.mockResolvedValue([]);
    mocks.userFindUnique.mockResolvedValue({ activeNicheId: 4 });
    mocks.nicheDelete.mockResolvedValue({});
    mocks.channelUpdateMany.mockResolvedValue({ count: 0 });
    mocks.userUpdate.mockResolvedValue({});
  });

  it('updates niche metadata and checks duplicate names', async () => {
    const req = new NextRequest('http://localhost:4000/api/niches/4', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Кофейни', color: 'amber', defaultCpmCategory: 'business' }),
    });
    const res = await PATCH(req, ctx('4'));
    expect(res.status).toBe(200);
    expect(mocks.nicheUpdate).toHaveBeenCalledWith({
      where: { id: 4 },
      data: { name: 'Кофейни', color: 'amber', defaultCpmCategory: 'business' },
    });
    expect(await res.json()).toEqual({ niche: { id: 4, name: 'Кофейни', color: 'amber' } });
  });

  it('returns 404 when niche belongs to another user or does not exist', async () => {
    mocks.nicheFindFirst.mockResolvedValueOnce(null);
    const req = new NextRequest('http://localhost:4000/api/niches/4', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Другая' }),
    });
    expect((await PATCH(req, ctx('4'))).status).toBe(404);
  });

  it('checks remaining subscriptions and pauses orphaned channels in batches before switching from the deleted niche', async () => {
    const linked = Array.from({ length: 100 }, (_, index) => ({ channelId: index + 10 }));
    mocks.userChannelFindMany
      .mockResolvedValueOnce(linked)
      .mockResolvedValueOnce(linked.slice(0, -2));
    mocks.nicheFindFirst
      .mockResolvedValueOnce({ id: 4 })
      .mockResolvedValueOnce({ id: 9 });

    const res = await DELETE(deleteRequest('4'), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, activeNicheId: 9 });
    expect(mocks.userFindUnique).toHaveBeenCalledWith({
      where: { id: 7 },
      select: { activeNicheId: true },
    });
    expect(mocks.nicheDelete).toHaveBeenCalledWith({ where: { id: 4 } });
    expect(mocks.userFindUnique).toHaveBeenCalledBefore(mocks.nicheDelete);
    expect(mocks.userChannelFindMany).toHaveBeenCalledTimes(2);
    expect(mocks.userChannelFindMany).toHaveBeenNthCalledWith(1, {
      where: { nicheId: 4 },
      select: { channelId: true },
    });
    expect(mocks.nicheDelete.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.userChannelFindMany.mock.invocationCallOrder[1]);
    expect(mocks.userChannelFindMany).toHaveBeenNthCalledWith(2, {
      where: { channelId: { in: linked.map((row) => row.channelId) }, isActive: true },
      select: { channelId: true },
      distinct: ['channelId'],
    });
    expect(mocks.channelUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.channelUpdateMany).toHaveBeenCalledWith({
      where: { id: { in: [108, 109] } },
      data: { isActive: false },
    });
    expect(mocks.nicheFindFirst).toHaveBeenNthCalledWith(2, {
      where: { userId: 7, isArchived: false },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    expect(mocks.userUpdate).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { activeNicheId: 9 },
    });
    expect(res.headers.get('set-cookie')).toContain(`${ACTIVE_NICHE_COOKIE_NAME}=9`);
  });

  it.each([undefined, '9', '12'])('keeps the active niche and leaves cookie %s alone when deleting another niche', async (cookie) => {
    mocks.userFindUnique.mockResolvedValue({ activeNicheId: 9 });
    mocks.nicheFindFirst
      .mockResolvedValueOnce({ id: 4 })
      .mockResolvedValueOnce({ id: 9 });
    mocks.userChannelFindMany.mockResolvedValue([{ channelId: 10 }]);

    const res = await DELETE(deleteRequest(cookie), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, activeNicheId: 9 });
    expect(mocks.nicheFindFirst).toHaveBeenCalledTimes(2);
    expect(mocks.nicheFindFirst).toHaveBeenNthCalledWith(2, {
      where: { id: 9, userId: 7, isArchived: false },
      select: { id: true },
    });
    expect(mocks.userUpdate).not.toHaveBeenCalled();
    expect(mocks.channelUpdateMany).not.toHaveBeenCalled();
    expect(res.headers.has('set-cookie')).toBe(false);
  });

  it('replaces a cookie pointing to the deleted niche with the saved active niche', async () => {
    mocks.userFindUnique.mockResolvedValue({ activeNicheId: 9 });
    mocks.nicheFindFirst
      .mockResolvedValueOnce({ id: 4 })
      .mockResolvedValueOnce({ id: 9 });

    const res = await DELETE(deleteRequest('4'), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, activeNicheId: 9 });
    expect(mocks.userUpdate).not.toHaveBeenCalled();
    expect(res.cookies.get(ACTIVE_NICHE_COOKIE_NAME)?.value).toBe('9');
  });

  it.each([null, 8])('selects a fallback when the saved active niche %s is missing or unavailable', async (activeNicheId) => {
    mocks.userFindUnique.mockResolvedValue({ activeNicheId });
    mocks.nicheFindFirst.mockResolvedValueOnce({ id: 4 });
    if (activeNicheId !== null) mocks.nicheFindFirst.mockResolvedValueOnce(null);
    mocks.nicheFindFirst.mockResolvedValueOnce({ id: 9 });

    const res = await DELETE(deleteRequest(), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, activeNicheId: 9 });
    expect(mocks.userUpdate).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { activeNicheId: 9 },
    });
    expect(res.cookies.get(ACTIVE_NICHE_COOKIE_NAME)?.value).toBe('9');
  });

  it('clears active cookie when last niche is deleted', async () => {
    mocks.nicheFindFirst
      .mockResolvedValueOnce({ id: 4 })
      .mockResolvedValueOnce(null);
    const res = await DELETE(deleteRequest('4'), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, activeNicheId: null });
    expect(mocks.userChannelFindMany).toHaveBeenCalledTimes(1);
    expect(mocks.channelUpdateMany).not.toHaveBeenCalled();
    expect(mocks.userUpdate).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { activeNicheId: null },
    });
    expect(res.cookies.get(ACTIVE_NICHE_COOKIE_NAME)).toMatchObject({
      value: '',
      expires: new Date(0),
    });
  });
});
