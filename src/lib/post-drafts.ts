import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { logger } from './logger';
import { getBestTimeRecommendation } from './metrics/best-time';
import {
  buildContentPlanFormatGuidance,
  normalizeContentPlanStatus,
  suggestNextPublishSlots,
} from './metrics/content-plan';
import { PERFORMANCE_HOURS, selectPerformanceSample } from './metrics/publication-performance';
import type { PublicationResult } from './publication-results';
import { findUserMyChannel } from './user-channels';
import type {
  ContentPlanRecommendations,
  PostDraftItem,
  PostDraftTargetFormat,
  PostDraftVariants,
} from './types';

export const MAX_DRAFT_TITLE_LENGTH = 200;
export const MAX_DRAFT_TEXT_LENGTH = 8000;
export const MAX_DRAFT_NOTE_LENGTH = 500;
export const MAX_DRAFT_REFERENCES = 5;
const MY_CHANNEL_LOOKBACK_DAYS = 60;

export const POST_DRAFT_INCLUDE = {
  targetChannel: {
    select: {
      id: true,
      title: true,
      username: true,
    },
  },
  references: {
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    include: {
      post: {
        select: {
          id: true,
          channelId: true,
          messageId: true,
          text: true,
          views: true,
          forwards: true,
          publishedAt: true,
          contentType: true,
          channel: {
            select: {
              title: true,
              username: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.PostDraftInclude;

export type PostDraftRecord = Prisma.PostDraftGetPayload<{
  include: typeof POST_DRAFT_INCLUDE;
}>;

export function parsePositiveIntId(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === 'string' && /^[1-9]\d*$/.test(raw.trim())) {
    const parsed = Number(raw.trim());
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function parsePlannedForDate(
  raw: unknown,
): { valid: true; value: Date | null } | { valid: false } {
  if (raw === null) return { valid: true, value: null };
  if (typeof raw !== 'string') return { valid: false };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { valid: true, value: null };
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return { valid: false };
  return { valid: true, value: parsed };
}

export function isValidTargetFormat(raw: unknown): raw is PostDraftTargetFormat {
  return raw === 'text' || raw === 'media';
}

export function parseReferencePostIds(
  raw: unknown,
): { valid: true; ids: number[] } | { valid: false; error: string } {
  if (raw === undefined) return { valid: true, ids: [] };
  if (!Array.isArray(raw)) {
    return { valid: false, error: 'Некорректный список референсных постов' };
  }
  const uniqueIds: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    const parsed = parsePositiveIntId(item);
    if (parsed === null) {
      return { valid: false, error: 'Некорректный ID референсного поста' };
    }
    if (!seen.has(parsed)) {
      seen.add(parsed);
      uniqueIds.push(parsed);
    }
  }
  if (uniqueIds.length > MAX_DRAFT_REFERENCES) {
    return {
      valid: false,
      error: `Можно привязать не более ${MAX_DRAFT_REFERENCES} референсных постов`,
    };
  }
  return { valid: true, ids: uniqueIds };
}

function sanitizeStringArray(raw: unknown, limit = 10): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed.length > 0) out.push(trimmed);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function normalizeDraftVariantsInput(
  raw: unknown,
): { valid: true; value: PostDraftVariants | null } | { valid: false } {
  if (raw === null) return { valid: true, value: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false };
  }
  const obj = raw as Record<string, unknown>;
  const alternatives: NonNullable<PostDraftVariants['alternatives']> = [];
  if (Array.isArray(obj.alternatives)) {
    for (const entry of obj.alternatives.slice(0, 6)) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const rec = entry as Record<string, unknown>;
        const draftText = typeof rec.draftText === 'string' ? rec.draftText.trim() : '';
        const title = typeof rec.title === 'string' ? rec.title.trim() : '';
        const angle = typeof rec.angle === 'string' ? rec.angle.trim() : '';
        if (draftText.length > 0) {
          alternatives.push({ angle, title, draftText });
        }
      }
    }
  }

  const normalized: PostDraftVariants = {
    hooks: sanitizeStringArray(obj.hooks, 10),
    ctas: sanitizeStringArray(obj.ctas, 10),
    ...(alternatives.length > 0 ? { alternatives } : {}),
    ...(Array.isArray(obj.channelVoiceNotes)
      ? { channelVoiceNotes: sanitizeStringArray(obj.channelVoiceNotes, 10) }
      : {}),
    ...(Array.isArray(obj.checklist)
      ? { checklist: sanitizeStringArray(obj.checklist, 10) }
      : {}),
    ...(obj.lastAiKind === 'post-draft' || obj.lastAiKind === 'post-transform'
      ? { lastAiKind: obj.lastAiKind }
      : {}),
    ...(typeof obj.lastUpdatedAt === 'string' ? { lastUpdatedAt: obj.lastUpdatedAt } : {}),
  };
  return { valid: true, value: normalized };
}

export function parseVariantsJson(raw: string | null): PostDraftVariants | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const normalized = normalizeDraftVariantsInput(parsed);
    return normalized.valid ? normalized.value : null;
  } catch {
    return null;
  }
}

export async function verifyReferencePostsAccess(
  userId: number,
  postIds: number[],
  nicheId: number | null = null,
): Promise<{ ok: true } | { ok: false; status: 403 | 404; error: string }> {
  if (postIds.length === 0) return { ok: true };

  const posts = await prisma.post.findMany({
    where: {
      id: { in: postIds },
      deletedAt: null,
    },
    select: {
      id: true,
      channelId: true,
      channel: { select: { isActive: true } },
    },
  });

  if (posts.length !== postIds.length || posts.some(p => !p.channel.isActive)) {
    return {
      ok: false,
      status: 404,
      error: 'Один или несколько референсных постов не найдены',
    };
  }

  const channelIds = [...new Set(posts.map(p => p.channelId))];
  const subscriptions = await prisma.userChannel.findMany({
    where: {
      userId,
      ...(nicheId !== null ? { nicheId } : {}),
      isActive: true,
      channelId: { in: channelIds },
    },
    select: { channelId: true },
  });
  const allowedChannelIds = new Set(subscriptions.map(s => s.channelId));
  if (channelIds.some(id => !allowedChannelIds.has(id))) {
    return {
      ok: false,
      status: 403,
      error: 'Нет доступа к каналу одного из референсных постов',
    };
  }

  return { ok: true };
}

export async function preservePeerCheckpointsForPublication(
  tx: Prisma.TransactionClient,
  userId: number,
  publishedPostId: number,
  nicheId: number | null = null,
): Promise<{ id: number } | null> {
  const target = await tx.post.findFirst({
    where: {
      id: publishedPostId,
      deletedAt: null,
      channel: {
        isActive: true,
        userChannels: {
          some: {
            userId,
            ...(nicheId !== null ? { nicheId } : {}),
            isActive: true,
            isMine: true,
          },
        },
      },
    },
    include: { snapshots: true, performanceCheckpoints: true },
  });
  if (!target) return null;

  const peers = await tx.post.findMany({
    where: {
      channelId: target.channelId,
      contentType: target.contentType,
      isAd: target.isAd,
      publishedAt: {
        gte: new Date(target.publishedAt.getTime() - 30 * 86_400_000),
        lte: target.publishedAt,
      },
    },
    include: { snapshots: true, performanceCheckpoints: true },
  });

  const checkpoints = peers.flatMap(peer =>
    PERFORMANCE_HOURS.flatMap(hoursAfterPost => {
      const sample = selectPerformanceSample(peer, hoursAfterPost);
      return sample
        ? [{ postId: peer.id, hoursAfterPost, views: sample.views, capturedAt: sample.capturedAt, source: 'snapshot' }]
        : [];
    }),
  );
  if (checkpoints.length > 0) {
    await tx.postPerformanceCheckpoint.createMany({ data: checkpoints, skipDuplicates: true });
  }

  return { id: target.id };
}

export function serializePostDraft(
  row: PostDraftRecord,
  publicationResult?: PublicationResult,
): PostDraftItem {
  return {
    id: row.id,
    userId: row.userId,
    ...(typeof row.nicheId === 'number' ? { nicheId: row.nicheId } : {}),
    targetChannelId: row.targetChannelId,
    targetChannelTitle: row.targetChannel?.title ?? null,
    targetChannelUsername: row.targetChannel?.username ?? null,
    title: row.title,
    draftText: row.draftText,
    status: normalizeContentPlanStatus(row.status),
    plannedFor: row.plannedFor ? row.plannedFor.toISOString() : null,
    note: row.note,
    targetFormat: isValidTargetFormat(row.targetFormat) ? row.targetFormat : 'text',
    variants: parseVariantsJson(row.variantsJson),
    sourceAnalysisId: row.sourceAnalysisId,
    publishedPostId: row.publishedPostId,
    publicationLinkedAt: row.publicationLinkedAt ? row.publicationLinkedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    references: row.references.map(ref => ({
      id: ref.id,
      postId: ref.postId,
      position: ref.position,
      post: {
        id: ref.post.id,
        channelId: ref.post.channelId,
        channelTitle: ref.post.channel.title,
        channelUsername: ref.post.channel.username,
        messageId: ref.post.messageId.toString(),
        text: ref.post.text,
        views: ref.post.views,
        forwards: ref.post.forwards,
        publishedAt: ref.post.publishedAt.toISOString(),
        contentType: ref.post.contentType,
      },
    })),
    ...(publicationResult !== undefined ? { publicationResult } : {}),
  };
}

export async function loadDraftContentPlanRecommendations(
  userId: number,
  drafts: ReadonlyArray<{ plannedFor: Date | string | null }>,
  nicheId: number | null = null,
): Promise<ContentPlanRecommendations> {
  const existingPlannedDates = drafts.map(item => item.plannedFor);
  let bestTime = null;
  try {
    bestTime = await getBestTimeRecommendation(userId, nicheId ?? undefined);
  } catch (error) {
    logger.warn('Failed to load best-time recommendations for drafts:', {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const slots = suggestNextPublishSlots(bestTime, existingPlannedDates, new Date(), 4);

  let formatGuidance = null;
  try {
    const myChannel = await findUserMyChannel(userId, nicheId);
    if (myChannel && typeof prisma.post?.findMany === 'function') {
      const since = new Date(Date.now() - MY_CHANNEL_LOOKBACK_DAYS * 86_400_000);
      const [myPosts, latestSnapshot] = await Promise.all([
        prisma.post.findMany({
          where: {
            channelId: myChannel.id,
            publishedAt: { gte: since },
          },
          orderBy: { publishedAt: 'desc' },
          take: 200,
          select: {
            publishedAt: true,
            text: true,
            views: true,
            reactions: true,
            comments: true,
            forwards: true,
            subscribersAtPublish: true,
            contentType: true,
          },
        }),
        typeof prisma.snapshot?.findFirst === 'function'
          ? prisma.snapshot.findFirst({
              where: { channelId: myChannel.id },
              orderBy: { collectedAt: 'desc' },
              select: { membersCount: true },
            })
          : Promise.resolve(null),
      ]);

      formatGuidance = buildContentPlanFormatGuidance(
        {
          id: myChannel.id,
          title: myChannel.title,
          lastCollectedAt: myChannel.lastCollectedAt,
          posts: myPosts,
          subscribersCount: latestSnapshot?.membersCount ?? null,
        },
        slots,
      );
    }
  } catch (error) {
    logger.warn('Failed to compute myChannel format guidance for drafts:', {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return { slots, formatGuidance };
}
