import type { Post, Prisma } from '@prisma/client';
import { savePerformanceCheckpoints } from './publication-performance';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import type { ReactionBreakdownItem } from '../lib/types';

export { CollectAlreadyRunningError, createSyncJob, markInterruptedSyncJob, updateSyncJobProgress, finalizeSyncJob } from './sync-jobs';

class HourlyEngagementError extends Error {
  constructor(cause: unknown) {
    super('Could not save hourly engagement', { cause });
  }
}

export async function addChannelToDb(params: {
  tgId: bigint;
  username: string | null;
  title: string;
  type: string;
  isMine: boolean;
}) {
  return await prisma.$transaction(async (tx) => {
    if (params.isMine) {
      await tx.channel.updateMany({
        where: { isMine: true },
        data: { isMine: false },
      });
    }

    const existing = await tx.channel.findFirst({
      where: {
        OR: [
          { tgId: params.tgId },
          ...(params.username ? [{ username: params.username }] : []),
        ],
      },
    });

    if (existing) {
      return await tx.channel.update({
        where: { id: existing.id },
        data: {
          isActive: true,
          isMine: params.isMine ? true : existing.isMine,
          title: params.title,
          username: params.username,
          type: params.type,
          lastError: null,
        },
      });
    }

    return await tx.channel.create({
      data: {
        tgId: params.tgId,
        username: params.username,
        title: params.title,
        type: params.type,
        isMine: params.isMine,
        isActive: true,
      },
    });
  });
}

export async function updateChannelTitle(channelId: number, title: string) {
  return await prisma.channel.update({
    where: { id: channelId },
    data: { title },
  });
}

export async function saveSnapshot(channelId: number, participantsCount: number) {
  return await prisma.snapshot.create({
    data: {
      channelId,
      membersCount: participantsCount,
      collectedAt: new Date(),
    },
  });
}

export async function getPreviousSnapshot(channelId: number) {
  return await prisma.snapshot.findFirst({
    where: { channelId },
    orderBy: { collectedAt: 'desc' },
  });
}

export async function getActiveChannels() {
  return await prisma.channel.findMany({
    where: { isActive: true },
    orderBy: { id: 'asc' },
  });
}

export async function updateChannelState(
  channelId: number,
  maxMessageId: bigint,
  oldMaxMessageId: bigint | null
) {
  await prisma.channel.update({
    where: { id: channelId },
    data: {
      lastMessageId: maxMessageId > 0n ? maxMessageId : oldMaxMessageId,
      lastCollectedAt: new Date(),
      lastError: null,
      consecutiveErrors: 0,
    },
  });
}

export async function updateChannelErrorState(
  channelId: number,
  errorMessage: string,
  newErrors: number,
  shouldDisable: boolean
) {
  return await prisma.channel.update({
    where: { id: channelId },
    data: {
      lastError: errorMessage,
      consecutiveErrors: newErrors,
      ...(shouldDisable ? { isActive: false } : {}),
    },
  });
}

export async function getExistingGroupPost(channelId: number, groupedId: bigint) {
    return await prisma.post.findFirst({
        where: { channelId, groupedId },
        orderBy: { messageId: 'asc' },
    });
}

export async function upsertPostWithStatus(params: {
    channelId: number;
    messageId: bigint;
    publishedAt: Date;
    views: number | null;
    reactions: number | null;
    reactionBreakdown?: ReactionBreakdownItem[] | null;
    comments: number | null;
    forwards: number | null;
    text: string | null;
    groupedId: bigint | null;
    subscribersAtPublish: number | null;
    isAd?: boolean;
    contentType?: string;
}): Promise<{ post: Post; created: boolean }> {
    const reactionBreakdown = params.reactionBreakdown?.map(item => ({ emoji: item.emoji, count: item.count }));
    const normalizedUpdateText = params.text && params.text.trim().length > 0 ? params.text : undefined;
    const upsert = {
        where: {
            channelId_messageId: {
                channelId: params.channelId,
                messageId: params.messageId,
            },
        },
        update: {
            views: params.views ?? undefined,
            reactions: params.reactions ?? undefined,
            reactionBreakdown,
            comments: params.comments ?? undefined,
            forwards: params.forwards ?? undefined,
            text: normalizedUpdateText,
            groupedId: params.groupedId ?? undefined,
            isAd: params.isAd ?? undefined,
            contentType: params.contentType ?? undefined,
        },
        create: {
            channelId: params.channelId,
            messageId: params.messageId,
            publishedAt: params.publishedAt,
            views: params.views,
            reactions: params.reactions,
            reactionBreakdown,
            comments: params.comments,
            forwards: params.forwards,
            text: params.text,
            groupedId: params.groupedId,
            subscribersAtPublish: params.subscribersAtPublish,
            isAd: params.isAd ?? false,
            contentType: params.contentType ?? 'text',
        },
    };

    let post: Post;
    let created: boolean;
    try {
        ({ post, created } = await prisma.$transaction(async (tx) => {
            let previous: { reactions: number | null; forwards: number | null } | null;
            try {
                previous = await tx.post.findUnique({
                    where: upsert.where,
                    select: { reactions: true, forwards: true },
                });
            } catch (error) {
                throw new HourlyEngagementError(error);
            }
            const saved = await tx.post.upsert(upsert);
            const reactionsAdded = previous?.reactions != null && params.reactions != null
                ? Math.max(0, params.reactions - previous.reactions) : 0;
            const forwardsAdded = previous?.forwards != null && params.forwards != null
                ? Math.max(0, params.forwards - previous.forwards) : 0;
            if (reactionsAdded > 0 || forwardsAdded > 0) {
                const hourStart = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
                try {
                    await tx.postEngagementHour.upsert({
                        where: { postId_hourStart: { postId: saved.id, hourStart } },
                        create: { channelId: params.channelId, postId: saved.id, hourStart, reactionsAdded, forwardsAdded },
                        update: {
                            reactionsAdded: { increment: reactionsAdded },
                            forwardsAdded: { increment: forwardsAdded },
                        },
                    });
                } catch (error) {
                    throw new HourlyEngagementError(error);
                }
            }
            return { post: saved, created: previous === null };
        }));
    } catch (error) {
        if (!(error instanceof HourlyEngagementError)) throw error;
        logger.warn('Hourly engagement unavailable; saving post without it', {
            channelId: params.channelId, messageId: params.messageId.toString(),
        }, error);
        post = await prisma.post.upsert(upsert);
        created = false;
    }

    if (params.views !== null && params.views !== undefined) {
        await savePerformanceCheckpoints(post.id,params.publishedAt,params.views).catch(error=>logger.warn('Performance checkpoint unavailable',{postId:post.id},error));
        const now = new Date();
        const postAgeMs = now.getTime() - params.publishedAt.getTime();
        if (postAgeMs >= 0 && postAgeMs <= 72 * 60 * 60 * 1000) {
            const previous = await prisma.postSnapshot.findFirst({
                where: { postId: post.id },
                orderBy: { collectedAt: 'desc' },
                select: { collectedAt: true },
            });
            if (!previous || now.getTime() - previous.collectedAt.getTime() >= 45 * 60 * 1000) {
                await prisma.postSnapshot.create({
                    data: { postId: post.id, views: params.views, collectedAt: now },
                });
            }
        }
    }
    return { post, created };
}

export async function cleanupOldPostEngagementHours(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    let deleted = 0;
    while (true) {
        const stale = await prisma.postEngagementHour.findMany({
            where: { hourStart: { lt: cutoff } }, select: { id: true }, orderBy: { id: 'asc' }, take: 1000,
        });
        if (stale.length === 0) break;
        const result = await prisma.postEngagementHour.deleteMany({
            where: { id: { in: stale.map(hour => hour.id) }, hourStart: { lt: cutoff } },
        });
        deleted += result.count;
        if (stale.length < 1000) break;
    }
    return deleted;
}

export interface PersistableMention {
    type: string;
    targetUsername?: string | null;
    targetTgId?: bigint | null;
    targetMessageId?: bigint | null;
}

function mentionIdentityKey(mention: PersistableMention): string {
    if (mention.type === 'forward') {
        return `forward:${mention.targetTgId?.toString() ?? ''}`;
    }
    return `${mention.type}:${(mention.targetUsername ?? '').toLowerCase()}:${mention.targetTgId?.toString() ?? ''}`;
}

interface MentionOptions {
    preserveExisting?: boolean;
    publishedAt?: Date;
}

function mentionContentKey(m: PersistableMention): string {
    return JSON.stringify([m.type, m.targetUsername, m.targetTgId?.toString(), m.targetMessageId?.toString()]);
}

export async function saveMentions(
    postId: number,
    channelId: number,
    mentions: PersistableMention[],
    options?: MentionOptions,
): Promise<void> {
    await prisma.$transaction(tx => syncPostMentions(tx, postId, channelId, mentions, options));
}

// Article recovery must update the post and its mentions in the same transaction.
export async function syncPostMentions(
    tx: Prisma.TransactionClient,
    postId: number,
    channelId: number,
    mentions: PersistableMention[],
    { preserveExisting, publishedAt }: MentionOptions = {},
): Promise<void> {
    if (preserveExisting && !mentions.length) return;
    const where = { sourcePostId: postId };
    const existing = await tx.mention.findMany({
        where,
        select: { type: true, targetUsername: true, targetTgId: true, targetMessageId: true, createdAt: true },
    });

    let toCreate = mentions;
    if (preserveExisting) {
        // A partial album may omit the original message ID for a known target.
        const known = new Set(existing.map(mentionIdentityKey));
        toCreate = mentions.filter(m => !known.has(mentionIdentityKey(m)));
    } else {
        if (existing.length === mentions.length &&
            (!publishedAt || existing.every(m => m.createdAt.getTime() === publishedAt.getTime()))) {
            const stored = existing.map(mentionContentKey).sort();
            const incoming = mentions.map(mentionContentKey).sort();
            if (stored.every((key, i) => key === incoming[i])) return;
        }
        if (existing.length) await tx.mention.deleteMany({ where });
    }

    if (toCreate.length) {
        const createdAt = publishedAt ?? new Date();
        await tx.mention.createMany({
            data: toCreate.map(m => ({
                sourcePostId: postId,
                sourceChannelId: channelId,
                targetUsername: m.targetUsername,
                targetTgId: m.targetTgId,
                targetMessageId: m.targetMessageId,
                type: m.type,
                createdAt,
            })),
        });
    }
}

export interface FraudSignalState {
  flag: boolean;
  value: number;
  reason: string;
}

export async function saveFraudSignal(channelId: number, signalType: string, state: FraudSignalState): Promise<void> {
  const now = new Date();
  if (!state.flag) {
    await prisma.fraudSignal.deleteMany({
      where: { channelId, signalType, detectedAt: { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) } },
    });
    return;
  }

  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
  await prisma.$transaction(async tx => {
    const where = { channelId, signalType, detectedAt: { gte: today, lt: tomorrow } };
    const existing = await tx.fraudSignal.findFirst({
      where,
      orderBy: { detectedAt: 'desc' },
      select: { id: true },
    });
    if (existing) {
      await tx.fraudSignal.update({
        where: { id: existing.id },
        data: { value: state.value, reason: state.reason, detectedAt: now },
      });
      await tx.fraudSignal.deleteMany({ where: { ...where, id: { not: existing.id } } });
    } else {
      await tx.fraudSignal.create({
        data: { channelId, signalType, value: state.value, reason: state.reason, detectedAt: now },
      });
    }
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 1000;
const MAX_CLEANUP_BATCHES = 10;
const SNAPSHOT_CLEANUP_CHANNEL_BATCH = 5000;
export const DEFAULT_RETENTION_DAYS = 90;

export async function cleanupOldPostSnapshots(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 30 * DAY_MS);
  let deleted = 0;
  for (let batch = 0; batch < MAX_CLEANUP_BATCHES; batch++) {
    const stale = await prisma.postSnapshot.findMany({
      where: { collectedAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: CLEANUP_BATCH_SIZE,
    });
    if (stale.length === 0) break;
    const result = await prisma.postSnapshot.deleteMany({
      where: { id: { in: stale.map(snapshot => snapshot.id) }, collectedAt: { lt: cutoff } },
    });
    deleted += result.count;
    if (stale.length < CLEANUP_BATCH_SIZE) break;
  }
  return deleted;
}

export async function cleanupOldPostImages(
  now: Date = new Date(),
  retentionDays = DEFAULT_RETENTION_DAYS,
): Promise<number> {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) return 0;
  if (typeof prisma.post?.findMany !== 'function' || typeof prisma.postImage?.deleteMany !== 'function') return 0;
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  let deleted = 0;
  for (let batch = 0; batch < MAX_CLEANUP_BATCHES; batch++) {
    const stalePosts = await prisma.post.findMany({
      where: { publishedAt: { lt: cutoff }, image: { isNot: null } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: CLEANUP_BATCH_SIZE,
    });
    if (stalePosts.length === 0) break;
    const result = await prisma.postImage.deleteMany({
      where: { postId: { in: stalePosts.map(post => post.id) } },
    });
    deleted += result.count;
    if (stalePosts.length < CLEANUP_BATCH_SIZE || result.count === 0) break;
  }
  return deleted;
}

export async function cleanupOldSnapshots(
  now: Date = new Date(),
  retentionDays = DEFAULT_RETENTION_DAYS,
): Promise<number> {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) return 0;
  if (typeof prisma.snapshot?.findMany !== 'function' || typeof prisma.snapshot?.deleteMany !== 'function') return 0;
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);

  const staleChannels = await prisma.snapshot.findMany({
    where: { collectedAt: { lt: cutoff } },
    distinct: ['channelId'],
    orderBy: { channelId: 'asc' },
    select: { channelId: true },
    take: SNAPSHOT_CLEANUP_CHANNEL_BATCH,
  });
  if (staleChannels.length === 0) return 0;

  const channelIds = staleChannels.map(row => row.channelId);
  const latestSnapshots = await prisma.snapshot.findMany({
    where: { channelId: { in: channelIds } },
    orderBy: [{ collectedAt: 'desc' }, { id: 'desc' }],
    distinct: ['channelId'],
    select: { id: true, channelId: true },
  });
  if (latestSnapshots.length === 0) return 0;

  const coveredChannelIds = latestSnapshots.map(row => row.channelId);
  const protectedIds = latestSnapshots.map(row => row.id);
  const protectedIdSet = new Set(protectedIds);

  let deleted = 0;
  for (let batch = 0; batch < MAX_CLEANUP_BATCHES; batch++) {
    const stale = await prisma.snapshot.findMany({
      where: {
        channelId: { in: coveredChannelIds },
        collectedAt: { lt: cutoff },
        id: { notIn: protectedIds },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: CLEANUP_BATCH_SIZE,
    });
    const ids = stale.map(snapshot => snapshot.id).filter(id => !protectedIdSet.has(id));
    if (ids.length === 0) break;
    const result = await prisma.snapshot.deleteMany({
      where: {
        id: { in: ids },
        collectedAt: { lt: cutoff },
      },
    });
    deleted += result.count;
    if (stale.length < CLEANUP_BATCH_SIZE || result.count === 0) break;
  }
  return deleted;
}

export async function cleanupOldFraudSignals(
  now: Date = new Date(),
  retentionDays = DEFAULT_RETENTION_DAYS,
): Promise<number> {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) return 0;
  if (typeof prisma.fraudSignal?.findMany !== 'function' || typeof prisma.fraudSignal?.deleteMany !== 'function') return 0;
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  let deleted = 0;
  for (let batch = 0; batch < MAX_CLEANUP_BATCHES; batch++) {
    const stale = await prisma.fraudSignal.findMany({
      where: { detectedAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: CLEANUP_BATCH_SIZE,
    });
    if (stale.length === 0) break;
    const result = await prisma.fraudSignal.deleteMany({
      where: { id: { in: stale.map(signal => signal.id) }, detectedAt: { lt: cutoff } },
    });
    deleted += result.count;
    if (stale.length < CLEANUP_BATCH_SIZE || result.count === 0) break;
  }
  return deleted;
}

export async function cleanupOldSyncJobs(
  now: Date = new Date(),
  retentionDays = DEFAULT_RETENTION_DAYS,
): Promise<number> {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) return 0;
  if (typeof prisma.syncJob?.findMany !== 'function' || typeof prisma.syncJob?.deleteMany !== 'function') return 0;
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  let deleted = 0;
  for (let batch = 0; batch < MAX_CLEANUP_BATCHES; batch++) {
    const stale = await prisma.syncJob.findMany({
      where: { status: { not: 'RUNNING' }, startedAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: CLEANUP_BATCH_SIZE,
    });
    if (stale.length === 0) break;
    const result = await prisma.syncJob.deleteMany({
      where: { id: { in: stale.map(job => job.id) }, status: { not: 'RUNNING' }, startedAt: { lt: cutoff } },
    });
    deleted += result.count;
    if (stale.length < CLEANUP_BATCH_SIZE || result.count === 0) break;
  }
  return deleted;
}
