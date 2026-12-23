import type { UserNiche } from '@prisma/client';
import { prisma } from './prisma';
import { metricsCache } from './cache';
import type { NicheColor, UserNicheMyChannelSummary, UserNicheSummary } from './types';

export const ACTIVE_NICHE_COOKIE_NAME = 'tgmon_niche';
export const NICHE_HEADER_NAME = 'x-niche-id';
export const MAX_NICHE_NAME_LENGTH = 60;
export const MAX_NICHE_DESCRIPTION_LENGTH = 200;

export const NICHE_COLORS = ['cyan', 'emerald', 'amber', 'violet', 'rose', 'sky'] as const;

export interface ResolvedNicheContext {
  userId: number | null;
  nicheId: number | null;
  niche: UserNiche | null;
}

export function isValidNicheColor(raw: unknown): raw is NicheColor {
  return typeof raw === 'string' && (NICHE_COLORS as readonly string[]).includes(raw);
}

export function normalizeNicheColor(raw: unknown): NicheColor {
  return isValidNicheColor(raw) ? raw : 'cyan';
}

export function parsePositiveNicheId(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 && raw <= 2_147_483_647 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 2_147_483_647 ? parsed : null;
  }
  return null;
}

export function normalizeNicheName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length === 0 || normalized.length > MAX_NICHE_NAME_LENGTH) return null;
  return normalized;
}

export function normalizeNicheDescription(
  raw: unknown,
): { valid: true; value: string | null } | { valid: false } {
  if (raw === undefined || raw === null) return { valid: true, value: null };
  if (typeof raw !== 'string') return { valid: false };
  const trimmed = raw.trim();
  if (trimmed.length > MAX_NICHE_DESCRIPTION_LENGTH) return { valid: false };
  return { valid: true, value: trimmed.length > 0 ? trimmed : null };
}

function readCookieFromHeader(cookieHeader: string | null, cookieName: string): string | undefined {
  if (!cookieHeader) return undefined;
  const match = new RegExp(`(?:^|;\\s*)${cookieName}=([^;]+)`).exec(cookieHeader);
  if (!match) return undefined;
  try {
    return decodeURIComponent(match[1].trim());
  } catch {
    return match[1].trim();
  }
}

export function extractCandidateNicheId(request?: Request | null): number | null {
  if (!request) return null;

  const headerValue = request.headers.get(NICHE_HEADER_NAME);
  const fromHeader = parsePositiveNicheId(headerValue);
  if (fromHeader !== null) return fromHeader;

  try {
    const url = new URL(request.url, 'http://localhost');
    const fromQuery = parsePositiveNicheId(url.searchParams.get('nicheId'));
    if (fromQuery !== null) return fromQuery;
  } catch {
    // Ignore malformed URLs in synthetic tests
  }

  const cookieValue = readCookieFromHeader(request.headers.get('cookie'), ACTIVE_NICHE_COOKIE_NAME);
  return parsePositiveNicheId(cookieValue);
}

export async function resolveUserNicheContext(
  userId: number | null,
  candidateNicheId?: number | null,
): Promise<ResolvedNicheContext> {
  if (userId === null) {
    return { userId: null, nicheId: null, niche: null };
  }

  if (typeof prisma?.userNiche?.findFirst !== 'function') {
    return { userId, nicheId: candidateNicheId ?? null, niche: null };
  }

  if (candidateNicheId != null) {
    const found = await prisma.userNiche.findFirst({
      where: { id: candidateNicheId, userId, isArchived: false },
    });
    if (found) {
      return { userId, nicheId: found.id, niche: found };
    }
  }

  if (typeof prisma.user?.findUnique === 'function') {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { activeNicheId: true },
    });
    if (user?.activeNicheId) {
      const activeNiche = await prisma.userNiche.findFirst({
        where: { id: user.activeNicheId, userId, isArchived: false },
      });
      if (activeNiche) {
        return { userId, nicheId: activeNiche.id, niche: activeNiche };
      }
    }
  }

  const fallback = await prisma.userNiche.findFirst({
    where: { userId, isArchived: false },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });

  return fallback
    ? { userId, nicheId: fallback.id, niche: fallback }
    : { userId, nicheId: null, niche: null };
}

export async function resolveRequestNiche(
  request: Request | undefined | null,
  userId: number | null,
): Promise<ResolvedNicheContext> {
  if (userId === null) {
    return { userId: null, nicheId: null, niche: null };
  }
  if (!request) {
    return resolveServerNiche(userId);
  }
  const candidateId = extractCandidateNicheId(request);
  return resolveUserNicheContext(userId, candidateId);
}

export async function resolveServerNiche(userId: number | null): Promise<ResolvedNicheContext> {
  if (userId === null) {
    return { userId: null, nicheId: null, niche: null };
  }
  let candidateId: number | null = null;
  try {
    const { cookies } = await import('next/headers');
    const cookieStore = await cookies();
    candidateId = parsePositiveNicheId(cookieStore.get(ACTIVE_NICHE_COOKIE_NAME)?.value);
  } catch {
    candidateId = null;
  }
  return resolveUserNicheContext(userId, candidateId);
}

export async function ensureDefaultNicheForUser(
  userId: number,
  defaultName = 'Основная ниша',
): Promise<UserNiche> {
  const existing = await prisma.userNiche.findFirst({
    where: { userId, isArchived: false },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });
  if (existing) {
    return existing;
  }

  let created: UserNiche;
  try {
    created = await prisma.userNiche.create({
      data: {
        userId,
        name: defaultName,
        defaultCpmCategory: 'general',
        color: 'cyan',
        sortOrder: 0,
      },
    });
  } catch (error) {
    const retryExisting = await prisma.userNiche.findFirst({
      where: { userId, isArchived: false },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    if (retryExisting) return retryExisting;
    throw error;
  }

  if (typeof prisma.user?.updateMany === 'function') {
    await prisma.user.updateMany({
      where: { id: userId, activeNicheId: null },
      data: { activeNicheId: created.id },
    });
  }

  return created;
}

export async function isNicheNameTaken(
  userId: number,
  name: string,
  excludeNicheId?: number,
): Promise<boolean> {
  const existingNiches = await prisma.userNiche.findMany({
    where: {
      userId,
      ...(excludeNicheId !== undefined ? { id: { not: excludeNicheId } } : {}),
    },
    select: { name: true },
  });
  const target = name.trim().toLowerCase();
  return existingNiches.some((row) => row.name.trim().toLowerCase() === target);
}

export async function listUserNichesWithSummary(
  userId: number,
  now: Date = new Date(),
): Promise<UserNicheSummary[]> {
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const cacheKey = `niches-hub:${userId}:${today.getTime()}`;
  const cached = metricsCache.get(cacheKey) as UserNicheSummary[] | null;
  if (cached) {
    return cached;
  }

  const niches = await prisma.userNiche.findMany({
    where: { userId, isArchived: false },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: {
      userChannels: {
        include: {
          channel: {
            select: {
              id: true,
              title: true,
              username: true,
              type: true,
              isActive: true,
            },
          },
        },
      },
    },
  });

  if (niches.length === 0) {
    metricsCache.set(cacheKey, []);
    return [];
  }

  const channelIds = Array.from(
    new Set(niches.flatMap((niche) => niche.userChannels.map((sub) => sub.channelId))),
  );
  const since24h = new Date(now.getTime() - 24 * 3_600_000);
  const firstErrDay = new Date(today.getTime() - 6 * 86_400_000);
  const since8d = new Date(now.getTime() - 8 * 86_400_000);

  const [dailyRows, latestSnapshots, posts24hGroups, fraud24hGroups, activeDraftGroups] = await Promise.all([
    channelIds.length > 0 && typeof prisma.channelMetricDaily?.findMany === 'function'
      ? prisma.channelMetricDaily.findMany({
          where: { channelId: { in: channelIds }, date: { gte: since8d } },
          orderBy: { date: 'desc' },
          select: { channelId: true, date: true, followers: true, err: true, postsCount: true },
        })
      : Promise.resolve([]),
    channelIds.length > 0 && typeof prisma.snapshot?.findMany === 'function'
      ? prisma.snapshot.findMany({
          where: { channelId: { in: channelIds } },
          orderBy: { collectedAt: 'desc' },
          distinct: ['channelId'],
          select: { channelId: true, membersCount: true },
        })
      : Promise.resolve([]),
    channelIds.length > 0 && typeof prisma.post?.groupBy === 'function'
      ? prisma.post.groupBy({
          by: ['channelId'],
          where: {
            channelId: { in: channelIds },
            deletedAt: null,
            publishedAt: { gte: since24h, lte: now },
          },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    channelIds.length > 0 && typeof prisma.fraudSignal?.groupBy === 'function'
      ? prisma.fraudSignal.groupBy({
          by: ['channelId'],
          where: {
            channelId: { in: channelIds },
            detectedAt: { gte: since24h, lte: now },
          },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    typeof prisma.postDraft?.groupBy === 'function'
      ? prisma.postDraft.groupBy({
          by: ['nicheId'],
          where: { userId, status: { not: 'published' } },
          _count: { _all: true },
        })
      : Promise.resolve([]),
  ]);

  const dailyByChannel = new Map<number, typeof dailyRows>();
  for (const row of dailyRows) {
    const list = dailyByChannel.get(row.channelId) ?? [];
    list.push(row);
    dailyByChannel.set(row.channelId, list);
  }

  const snapshotMembersByChannel = new Map<number, number>();
  for (const snap of latestSnapshots) {
    snapshotMembersByChannel.set(snap.channelId, snap.membersCount);
  }

  const posts24hByChannel = new Map<number, number>();
  for (const group of posts24hGroups) {
    posts24hByChannel.set(group.channelId, group._count._all);
  }

  const fraud24hByChannel = new Map<number, number>();
  for (const group of fraud24hGroups) {
    fraud24hByChannel.set(group.channelId, group._count._all);
  }

  const activeDraftsByNiche = new Map<number, number>();
  for (const group of activeDraftGroups) {
    activeDraftsByNiche.set(group.nicheId, group._count._all);
  }

  const summaries: UserNicheSummary[] = niches.map((niche) => {
    const totalChannels = niche.userChannels.length;
    const activeSubs = niche.userChannels.filter((sub) => sub.isActive && sub.channel.isActive);
    const activeChannels = activeSubs.length;

    let totalSubscribers = 0;
    let posts24h = 0;
    let fraudSignals24h = 0;
    const errValues: number[] = [];

    for (const sub of activeSubs) {
      const chDaily = dailyByChannel.get(sub.channelId) ?? [];
      const latestDaily = chDaily[0];
      const members = latestDaily?.followers ?? snapshotMembersByChannel.get(sub.channelId) ?? 0;
      totalSubscribers += members;
      posts24h += posts24hByChannel.get(sub.channelId) ?? 0;
      fraudSignals24h += fraud24hByChannel.get(sub.channelId) ?? 0;

      if (sub.channel.type !== 'channel') continue;
      let postsCount = 0;
      let weightedErr = 0;
      for (const row of chDaily) {
        if (row.date < firstErrDay || row.date > today || !Number.isFinite(row.err)) continue;
        const weight = row.postsCount ?? (row.err > 0 ? 1 : 0);
        if (weight <= 0) continue;
        postsCount += weight;
        weightedErr += row.err * weight;
      }
      if (postsCount > 0) errValues.push(Number((weightedErr / postsCount).toFixed(2)));
    }

    const avgErr7d =
      errValues.length > 0
        ? Number((errValues.reduce((sum, val) => sum + val, 0) / errValues.length).toFixed(2))
        : null;

    const mineSub =
      activeSubs.find((sub) => sub.isMine) ?? niche.userChannels.find((sub) => sub.isMine) ?? null;

    let myChannel: UserNicheMyChannelSummary | null = null;
    if (mineSub) {
      const chDaily = dailyByChannel.get(mineSub.channelId) ?? [];
      const latestDaily = chDaily[0];
      const oldestDaily = chDaily.length > 1 ? chDaily[chDaily.length - 1] : null;
      const currentMembers =
        latestDaily?.followers ?? snapshotMembersByChannel.get(mineSub.channelId) ?? null;
      const delta7dPercent =
        latestDaily && oldestDaily && oldestDaily.followers > 0
          ? Number((((latestDaily.followers - oldestDaily.followers) / oldestDaily.followers) * 100).toFixed(2))
          : null;

      myChannel = {
        id: mineSub.channel.id,
        title: mineSub.channel.title,
        username: mineSub.channel.username,
        currentMembers,
        delta7dPercent,
      };
    }

    return {
      id: niche.id,
      name: niche.name,
      description: niche.description ?? null,
      color: normalizeNicheColor(niche.color),
      defaultCpmCategory: niche.defaultCpmCategory || 'general',
      sortOrder: niche.sortOrder,
      totalChannels,
      activeChannels,
      myChannel,
      totalSubscribers,
      avgErr7d,
      posts24h,
      fraudSignals24h,
      activeDraftsCount: activeDraftsByNiche.get(niche.id) ?? 0,
      createdAt: niche.createdAt.toISOString(),
      updatedAt: niche.updatedAt.toISOString(),
    };
  });

  metricsCache.set(cacheKey, summaries);
  return summaries;
}
