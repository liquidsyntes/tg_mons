import { prisma } from './prisma';
import { getOverviewStats } from './metrics';
import { metricsCache } from './cache';
import type { OverviewStats } from './types';

const MS_DAY = 24 * 3600 * 1000;
const DASHBOARD_TIMELINE_DAYS = 30;
const DAILY_BASELINE_LOOKBACK_DAYS = 30;

const utcShortDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: 'short',
  timeZone: 'UTC',
});

interface DailyWindowEntry {
  followers: number;
  postsCount: number;
}

function toUtcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export interface DashboardStats {
  totalChannels: number;
  totalSubscribers: number;
  totalPosts30d: number;
  avgGrowthRate: number;
  avgErr: number | null;
  avgScore?: number;
  topGainers: Array<{
    id: number;
    title: string;
    username: string | null;
    currentMembers: number;
    delta7d: number;
    percent7d: number;
  }>;
  topLosers: Array<{
    id: number;
    title: string;
    username: string | null;
    currentMembers: number;
    delta7d: number;
    percent7d: number;
  }>;
  postsTimeline: Array<{ date: string; count: number }>;
  subscribersTimeline: Array<{ date: string; count: number }>;
}

export async function getDashboardStats(
  userId?: number | null,
  nicheId?: number | null,
): Promise<DashboardStats> {
  const overviewCacheKey = userId
    ? nicheId != null
      ? `overview:${userId}:${nicheId}`
      : `overview:${userId}`
    : 'overview';
  const cachedOverview = metricsCache.get(overviewCacheKey) as OverviewStats | null;
  const overview = cachedOverview
    ?? (nicheId != null ? await getOverviewStats(userId, nicheId) : await getOverviewStats(userId));
  
  // Combine all active channels
  const allMetrics = overview.channels.filter(c => c.isActive);
  if (overview.myChannel?.isActive && !allMetrics.find(c => c.id === overview.myChannel!.id)) {
    allMetrics.push(overview.myChannel);
  }

  const totalChannels = allMetrics.length;
  const totalSubscribers = allMetrics.reduce((sum, c) => sum + (c.currentMembers || 0), 0);
  const totalPosts30d = allMetrics.reduce((sum, c) => sum + (c.posts30d || 0), 0);

  // average growth rate 7d
  const validGrowth = allMetrics.filter(c => c.delta7d.percent !== null);
  const avgGrowthRate = validGrowth.length > 0 
    ? validGrowth.reduce((sum, c) => sum + c.delta7d.percent!, 0) / validGrowth.length 
    : 0;

  // average err 7d
  const validErr = allMetrics.flatMap(c =>
    c.type === 'channel' && c.err7d !== null && Number.isFinite(c.err7d) ? [c.err7d] : []
  );
  const avgErr = validErr.length > 0 
    ? validErr.reduce((sum, err) => sum + err, 0) / validErr.length
    : null;

  const validScore = allMetrics.filter(c => c.contentScore !== undefined);
  const avgScore = validScore.length > 0
    ? validScore.reduce((sum, c) => sum + c.contentScore!, 0) / validScore.length
    : undefined;

  const gainers = [...allMetrics]
    .filter(c => (c.delta7d.abs || 0) > 0)
    .sort((a, b) => (b.delta7d.abs || 0) - (a.delta7d.abs || 0))
    .slice(0, 5)
    .map(c => ({
      id: c.id,
      title: c.title,
      username: c.username,
      currentMembers: c.currentMembers || 0,
      delta7d: c.delta7d.abs || 0,
      percent7d: c.delta7d.percent || 0
    }));

  const losers = [...allMetrics]
    .filter(c => (c.delta7d.abs || 0) < 0)
    .sort((a, b) => (a.delta7d.abs || 0) - (b.delta7d.abs || 0))
    .slice(0, 5)
    .map(c => ({
      id: c.id,
      title: c.title,
      username: c.username,
      currentMembers: c.currentMembers || 0,
      delta7d: c.delta7d.abs || 0,
      percent7d: c.delta7d.percent || 0
    }));

  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const firstDayUtc = new Date(todayUtc.getTime() - (DASHBOARD_TIMELINE_DAYS - 1) * MS_DAY);
  const tomorrowUtc = new Date(todayUtc.getTime() + MS_DAY);

  const utcDays: Array<{ key: string; label: string }> = [];
  const postsByDate = new Map<string, number>();
  const subscribersByDate = new Map<string, number>();

  for (let i = 0; i < DASHBOARD_TIMELINE_DAYS; i++) {
    const dayDate = new Date(firstDayUtc.getTime() + i * MS_DAY);
    const key = toUtcDateKey(dayDate);
    utcDays.push({ key, label: utcShortDateFormatter.format(dayDate) });
    postsByDate.set(key, 0);
    subscribersByDate.set(key, 0);
  }

  const firstDayKey = utcDays[0].key;
  const todayKey = utcDays[utcDays.length - 1].key;
  const activeChannelIds = allMetrics.map(c => c.id);
  const activeIdSet = new Set(activeChannelIds);

  if (activeChannelIds.length > 0) {
    const materializedChannelIds = new Set<number>();
    const baselineBeforeWindow = new Map<number, { dateKey: string; followers: number }>();
    const windowRowsByChannel = new Map<number, Map<string, DailyWindowEntry>>();

    if (typeof prisma.channelMetricDaily?.findMany === 'function') {
      const lookbackStartUtc = new Date(firstDayUtc.getTime() - DAILY_BASELINE_LOOKBACK_DAYS * MS_DAY);
      const dailyRows = await prisma.channelMetricDaily.findMany({
        where: {
          channelId: { in: activeChannelIds },
          channel: { isActive: true },
          date: { gte: lookbackStartUtc, lte: todayUtc },
        },
        select: {
          channelId: true,
          date: true,
          followers: true,
          postsCount: true,
        },
        orderBy: { date: 'asc' },
      });

      for (const row of dailyRows) {
        if (!activeIdSet.has(row.channelId)) continue;
        const rowDateKey = toUtcDateKey(row.date);
        if (rowDateKey > todayKey) continue;

        materializedChannelIds.add(row.channelId);
        if (rowDateKey < firstDayKey) {
          const prev = baselineBeforeWindow.get(row.channelId);
          if (!prev || rowDateKey >= prev.dateKey) {
            baselineBeforeWindow.set(row.channelId, { dateKey: rowDateKey, followers: row.followers });
          }
          continue;
        }

        let channelDays = windowRowsByChannel.get(row.channelId);
        if (!channelDays) {
          channelDays = new Map<string, DailyWindowEntry>();
          windowRowsByChannel.set(row.channelId, channelDays);
        }
        channelDays.set(rowDateKey, { followers: row.followers, postsCount: row.postsCount });
      }
    }

    if (materializedChannelIds.size > 0) {
      const currentFollowers = new Map<number, number>();
      for (const [channelId, baseline] of baselineBeforeWindow.entries()) {
        currentFollowers.set(channelId, baseline.followers);
      }

      for (const { key } of utcDays) {
        let daySubscribers = 0;
        let dayPosts = postsByDate.get(key) ?? 0;

        for (const channelId of materializedChannelIds) {
          const dayRow = windowRowsByChannel.get(channelId)?.get(key);
          if (dayRow) {
            dayPosts += dayRow.postsCount;
            currentFollowers.set(channelId, dayRow.followers);
          }
          daySubscribers += currentFollowers.get(channelId) ?? 0;
        }

        postsByDate.set(key, dayPosts);
        subscribersByDate.set(key, (subscribersByDate.get(key) ?? 0) + daySubscribers);
      }
    }

    // Fallback to raw Post/Snapshot only for active channels missing from ChannelMetricDaily
    const fallbackChannelIds = activeChannelIds.filter(id => !materializedChannelIds.has(id));
    if (fallbackChannelIds.length > 0) {
      const fallbackIdSet = new Set(fallbackChannelIds);
      const fallbackFilter = { channelId: { in: fallbackChannelIds }, channel: { isActive: true } };

      const [posts, snapshots, baselineSnapshots] = await Promise.all([
        prisma.post.findMany({
          where: { publishedAt: { gte: firstDayUtc, lt: tomorrowUtc }, ...fallbackFilter },
          select: { publishedAt: true },
        }),
        prisma.snapshot.findMany({
          where: { collectedAt: { gte: firstDayUtc, lt: tomorrowUtc }, ...fallbackFilter },
          select: { channelId: true, membersCount: true, collectedAt: true },
          orderBy: { collectedAt: 'asc' },
        }),
        prisma.snapshot.findMany({
          where: { collectedAt: { lt: firstDayUtc }, ...fallbackFilter },
          orderBy: { collectedAt: 'desc' },
          distinct: ['channelId'],
          select: { channelId: true, membersCount: true },
        }),
      ]);

      for (const post of posts) {
        const key = toUtcDateKey(post.publishedAt);
        const current = postsByDate.get(key);
        if (current !== undefined) {
          postsByDate.set(key, current + 1);
        }
      }

      const fallbackLastMembers = new Map<number, number>();
      for (const snap of baselineSnapshots) {
        if (fallbackIdSet.has(snap.channelId) && !fallbackLastMembers.has(snap.channelId)) {
          fallbackLastMembers.set(snap.channelId, snap.membersCount);
        }
      }

      const dayLastSnapshot = new Map<string, Map<number, number>>();
      const sortedSnapshots = [...snapshots].sort(
        (a, b) => a.collectedAt.getTime() - b.collectedAt.getTime(),
      );
      for (const snap of sortedSnapshots) {
        if (!fallbackIdSet.has(snap.channelId)) continue;
        const key = toUtcDateKey(snap.collectedAt);
        let dayMap = dayLastSnapshot.get(key);
        if (!dayMap) {
          dayMap = new Map<number, number>();
          dayLastSnapshot.set(key, dayMap);
        }
        dayMap.set(snap.channelId, snap.membersCount);
      }

      for (const { key } of utcDays) {
        const updates = dayLastSnapshot.get(key);
        if (updates) {
          for (const [channelId, membersCount] of updates.entries()) {
            fallbackLastMembers.set(channelId, membersCount);
          }
        }
        let fallbackTotal = 0;
        for (const membersCount of fallbackLastMembers.values()) {
          fallbackTotal += membersCount;
        }
        subscribersByDate.set(key, (subscribersByDate.get(key) ?? 0) + fallbackTotal);
      }
    }
  }

  const postsTimeline = utcDays.map(({ key, label }) => ({
    date: label,
    count: postsByDate.get(key) ?? 0,
  }));

  const subscribersTimeline = utcDays.map(({ key, label }) => ({
    date: label,
    count: subscribersByDate.get(key) ?? 0,
  }));

  return {
    totalChannels,
    totalSubscribers,
    totalPosts30d,
    avgGrowthRate,
    avgErr,
    avgScore,
    topGainers: gainers,
    topLosers: losers,
    postsTimeline,
    subscribersTimeline
  };
}
