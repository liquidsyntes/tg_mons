import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDashboardStats } from '../dashboard';
import { getOverviewStats } from '../metrics';
import { metricsCache } from '../cache';
import { prisma } from '../prisma';
import { channel } from './fixtures/channel-metrics';
import type { ChannelMetrics } from '../types';

vi.mock('../metrics', () => ({ getOverviewStats: vi.fn() }));
vi.mock('../prisma', () => ({ prisma: {
  channelMetricDaily: { findMany: vi.fn().mockResolvedValue([]) },
  post: { findMany: vi.fn().mockResolvedValue([]) },
  snapshot: { findMany: vi.fn().mockResolvedValue([]) },
} }));

function overview(channels: ChannelMetrics[], myChannel: ChannelMetrics | null = null): void {
  vi.mocked(getOverviewStats).mockResolvedValue({
    channels, myChannel, totalChannels: channels.length,
    activeChannels: channels.filter(item => item.isActive).length, lastGlobalUpdate: null,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  metricsCache.invalidate();
  vi.mocked(prisma.channelMetricDaily.findMany).mockResolvedValue([]);
  vi.mocked(prisma.post.findMany).mockResolvedValue([]);
  vi.mocked(prisma.snapshot.findMany).mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
  metricsCache.invalidate();
});

describe('dashboard metric semantics', () => {
  it('averages ERR, ignores groups and missing/non-finite values, and returns Content Score', async () => {
    overview([
      { ...channel, id: 1, err7d: 2, vr7d: 50, contentScore: 70 },
      { ...channel, id: 2, err7d: 4, vr7d: 80, contentScore: 90 },
      { ...channel, id: 3, type: 'group', err7d: 100 },
      { ...channel, id: 4, err7d: null },
      { ...channel, id: 5, err7d: NaN },
      { ...channel, id: 6, err7d: Infinity },
    ]);
    const result = await getDashboardStats();
    expect(result.avgErr).toBe(3);
    expect(result.avgScore).toBe(80);
  });

  it('preserves zero ERR and does not count my channel twice', async () => {
    const mine = { ...channel, isMine: true, err7d: 0 };
    overview([mine, { ...channel, id: 2, err7d: 4 }], mine);
    expect((await getDashboardStats()).avgErr).toBe(2);
  });

  it.each([
    { channels: [] },
    { channels: [{ ...channel, err7d: null }] },
    { channels: [{ ...channel, type: 'group' as const }] },
  ])(
    'returns null when no channel ERR is available', async ({ channels }) => {
      overview(channels);
      expect((await getDashboardStats()).avgErr).toBeNull();
    },
  );

  it('excludes inactive channels from KPIs and timeline queries', async () => {
    overview([
      { ...channel, id: 1, currentMembers: 1000, posts30d: 5 },
      { ...channel, id: 2, currentMembers: 2000, posts30d: 10, isActive: false },
    ]);

    const result = await getDashboardStats();

    expect(result.totalChannels).toBe(1);
    expect(result.totalSubscribers).toBe(1000);
    expect(result.totalPosts30d).toBe(5);
    expect(prisma.post.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ channel: { isActive: true } }),
    }));
    expect(prisma.snapshot.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.snapshot.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ channel: { isActive: true }, collectedAt: { lt: expect.any(Date) } }),
      orderBy: { collectedAt: 'desc' },
      distinct: ['channelId'],
      select: { channelId: true, membersCount: true },
    }));
  });

  it('builds 30-day Russian UTC timelines from a single ChannelMetricDaily query', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T23:30:00.000Z'));

    overview([
      { ...channel, id: 1, currentMembers: 1200, posts30d: 10 },
      { ...channel, id: 2, currentMembers: 800, posts30d: 5 },
      { ...channel, id: 3, currentMembers: 5000, posts30d: 99, isActive: false },
    ]);

    vi.mocked(prisma.channelMetricDaily.findMany).mockResolvedValue([
      { channelId: 1, date: new Date('2026-11-27T00:00:00.000Z'), followers: 1000, postsCount: 2 },
      { channelId: 2, date: new Date('2026-11-27T00:00:00.000Z'), followers: 700, postsCount: 1 },
      { channelId: 1, date: new Date('2026-12-26T00:00:00.000Z'), followers: 1200, postsCount: 4 },
      { channelId: 2, date: new Date('2026-12-26T00:00:00.000Z'), followers: 800, postsCount: 3 },
    ] as never);

    const result = await getDashboardStats();

    expect(prisma.channelMetricDaily.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.channelMetricDaily.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        channelId: { in: [1, 2] },
        channel: { isActive: true },
      }),
    }));
    expect(prisma.post.findMany).not.toHaveBeenCalled();
    expect(prisma.snapshot.findMany).not.toHaveBeenCalled();

    expect(result.postsTimeline).toHaveLength(30);
    expect(result.subscribersTimeline).toHaveLength(30);
    expect(result.postsTimeline[0]).toEqual({ date: '27 нояб.', count: 3 });
    expect(result.postsTimeline[29]).toEqual({ date: '26 дек.', count: 7 });
    expect(result.subscribersTimeline[0]).toEqual({ date: '27 нояб.', count: 1700 });
    expect(result.subscribersTimeline[29]).toEqual({ date: '26 дек.', count: 2000 });
    expect(result.postsTimeline.some((item) => item.date === '27 дек.')).toBe(false);
    expect(result.postsTimeline.some((item) => /Dec|Nov/i.test(item.date))).toBe(false);
  });

  it('carries forward followers across missing days and uses pre-window baseline without counting baseline posts', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T12:00:00.000Z'));

    overview([
      { ...channel, id: 1, currentMembers: 1150, posts30d: 4 },
      { ...channel, id: 2, currentMembers: 500, posts30d: 2 },
    ]);

    // Intentionally unsorted to verify order-independence
    vi.mocked(prisma.channelMetricDaily.findMany).mockResolvedValue([
      { channelId: 1, date: new Date('2026-12-01T00:00:00.000Z'), followers: 1150, postsCount: 1 },
      { channelId: 1, date: new Date('2026-11-29T00:00:00.000Z'), followers: 1100, postsCount: 3 },
      { channelId: 2, date: new Date('2026-11-27T00:00:00.000Z'), followers: 500, postsCount: 2 },
      { channelId: 1, date: new Date('2026-11-25T00:00:00.000Z'), followers: 1000, postsCount: 9 },
      { channelId: 1, date: new Date('2026-11-20T00:00:00.000Z'), followers: 900, postsCount: 5 },
    ] as never);

    const result = await getDashboardStats();

    expect(result.subscribersTimeline.slice(0, 5)).toEqual([
      { date: '27 нояб.', count: 1500 },
      { date: '28 нояб.', count: 1500 },
      { date: '29 нояб.', count: 1600 },
      { date: '30 нояб.', count: 1600 },
      { date: '01 дек.', count: 1650 },
    ]);
    expect(result.postsTimeline.slice(0, 5)).toEqual([
      { date: '27 нояб.', count: 2 },
      { date: '28 нояб.', count: 0 },
      { date: '29 нояб.', count: 3 },
      { date: '30 нояб.', count: 0 },
      { date: '01 дек.', count: 1 },
    ]);
    const totalTimelinePosts = result.postsTimeline.reduce((sum, item) => sum + item.count, 0);
    expect(totalTimelinePosts).toBe(6);
  });

  it('falls back to Post/Snapshot only for channels missing from ChannelMetricDaily', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T12:00:00.000Z'));

    overview([
      { ...channel, id: 1, currentMembers: 1000, posts30d: 2 },
      { ...channel, id: 2, currentMembers: 500, posts30d: 1 },
    ]);

    vi.mocked(prisma.channelMetricDaily.findMany).mockResolvedValue([
      { channelId: 1, date: new Date('2026-12-26T00:00:00.000Z'), followers: 1000, postsCount: 2 },
    ] as never);

    vi.mocked(prisma.post.findMany).mockResolvedValue([
      { publishedAt: new Date('2026-12-26T10:00:00.000Z') },
    ] as never);
    vi.mocked(prisma.snapshot.findMany)
      .mockResolvedValueOnce([
        { channelId: 2, membersCount: 500, collectedAt: new Date('2026-12-26T08:00:00.000Z') },
      ] as never)
      .mockResolvedValueOnce([
        { channelId: 2, membersCount: 400 },
      ] as never);

    const result = await getDashboardStats();

    expect(prisma.post.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ channelId: { in: [2] }, channel: { isActive: true } }),
    }));
    expect(prisma.snapshot.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ channelId: { in: [2] }, channel: { isActive: true } }),
    }));
    expect(result.postsTimeline[29]).toEqual({ date: '26 дек.', count: 3 });
    expect(result.subscribersTimeline[0]).toEqual({ date: '27 нояб.', count: 400 });
    expect(result.subscribersTimeline[29]).toEqual({ date: '26 дек.', count: 1500 });
  });

  it('falls back gracefully when prisma.channelMetricDaily is unavailable', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T12:00:00.000Z'));

    overview([{ ...channel, id: 1, currentMembers: 300, posts30d: 1 }]);
    vi.mocked(prisma.post.findMany).mockResolvedValue([
      { publishedAt: new Date('2026-12-26T09:00:00.000Z') },
    ] as never);
    vi.mocked(prisma.snapshot.findMany)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ channelId: 1, membersCount: 300 }] as never);

    const prismaRecord = prisma as { channelMetricDaily?: unknown };
    const originalDaily = prismaRecord.channelMetricDaily;
    prismaRecord.channelMetricDaily = undefined;
    try {
      const result = await getDashboardStats();
      expect(result.postsTimeline[29]).toEqual({ date: '26 дек.', count: 1 });
      expect(result.subscribersTimeline[29]).toEqual({ date: '26 дек.', count: 300 });
    } finally {
      prismaRecord.channelMetricDaily = originalDaily;
    }
  });

  it('reuses cached overview for matching userId/nicheId without calling getOverviewStats', async () => {
    const cached = {
      channels: [{ ...channel, id: 1, currentMembers: 777, posts30d: 3, err7d: 5 }],
      myChannel: null,
      totalChannels: 1,
      activeChannels: 1,
      lastGlobalUpdate: null,
    };
    metricsCache.set('overview:3:9', cached);
    overview([{ ...channel, id: 2, currentMembers: 999, posts30d: 7, err7d: 2 }]);

    const hitResult = await getDashboardStats(3, 9);
    expect(getOverviewStats).not.toHaveBeenCalled();
    expect(hitResult.totalSubscribers).toBe(777);

    const missResult = await getDashboardStats(3, 10);
    expect(getOverviewStats).toHaveBeenCalledWith(3, 10);
    expect(missResult.totalSubscribers).toBe(999);
    expect(metricsCache.get('overview:3:10')).toBeNull();
  });

  it('returns 30 zero points without database queries when there are no active channels', async () => {
    overview([{ ...channel, id: 1, isActive: false }]);

    const result = await getDashboardStats();

    expect(result.totalChannels).toBe(0);
    expect(result.postsTimeline).toHaveLength(30);
    expect(result.subscribersTimeline).toHaveLength(30);
    expect(result.postsTimeline.every((item) => item.count === 0)).toBe(true);
    expect(result.subscribersTimeline.every((item) => item.count === 0)).toBe(true);
    expect(prisma.channelMetricDaily.findMany).not.toHaveBeenCalled();
    expect(prisma.post.findMany).not.toHaveBeenCalled();
    expect(prisma.snapshot.findMany).not.toHaveBeenCalled();
  });
});
