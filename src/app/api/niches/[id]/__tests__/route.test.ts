import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
  nicheFindFirst: vi.fn(),
  nicheUpdate: vi.fn(),
  nicheDelete: vi.fn(),
  userChannelFindMany: vi.fn(),
  userChannelCount: vi.fn(),
  channelUpdate: vi.fn(),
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
        userChannel: { findMany: mocks.userChannelFindMany, count: mocks.userChannelCount },
        userNiche: { delete: mocks.nicheDelete, findFirst: mocks.nicheFindFirst },
        channel: { update: mocks.channelUpdate },
        user: { update: mocks.userUpdate },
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
    mocks.userChannelCount.mockResolvedValue(0);
    mocks.nicheDelete.mockResolvedValue({});
    mocks.channelUpdate.mockResolvedValue({});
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

  it('deletes niche, keeps globally shared channels active, pauses orphaned channels, and switches activeNicheId', async () => {
    mocks.userChannelFindMany.mockResolvedValue([{ channelId: 10 }, { channelId: 11 }]);
    mocks.userChannelCount.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    mocks.nicheFindFirst
      .mockResolvedValueOnce({ id: 4 })
      .mockResolvedValueOnce({ id: 9 });

    const req = new NextRequest('http://localhost:4000/api/niches/4', { method: 'DELETE' });
    const res = await DELETE(req, ctx('4'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, activeNicheId: 9 });
    expect(mocks.channelUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.channelUpdate).toHaveBeenCalledWith({
      where: { id: 11 },
      data: { isActive: false },
    });
    expect(mocks.userUpdate).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { activeNicheId: 9 },
    });
    expect(res.headers.get('set-cookie')).toContain(`${ACTIVE_NICHE_COOKIE_NAME}=9`);
  });

  it('clears active cookie when last niche is deleted', async () => {
    mocks.nicheFindFirst
      .mockResolvedValueOnce({ id: 4 })
      .mockResolvedValueOnce(null);
    const req = new NextRequest('http://localhost:4000/api/niches/4', { method: 'DELETE' });
    const res = await DELETE(req, ctx('4'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, activeNicheId: null });
    expect(res.headers.get('set-cookie')).toContain(`${ACTIVE_NICHE_COOKIE_NAME}=;`);
  });
});
