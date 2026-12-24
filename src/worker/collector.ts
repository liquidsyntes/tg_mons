import type { Api, TelegramClient } from 'telegram';
import { disconnectTelegramClient, getTelegramClient } from './client';
import { materializeDailyMetrics } from '../lib/materialize';
import { calculateChannelMetrics } from '../lib/metrics';
import { checkChannelAlertRules } from '../lib/alerts/evaluate';
import { formatSyncJobErrorSummary, type SyncChannelFailure } from '../lib/ops';
import { logger } from '../lib/logger';
import { invalidateWebCacheBestEffort } from './cache-invalidation';
import { collectSensitiveEnvSecrets } from './operational-errors';
import {
  resolveChannelEntity,
  fetchFullChannel,
  fetchChannelMessages,
  TelegramTimeoutError,
  parseChannelIdentifier,
} from './fetcher';
import {
  addChannelToDb,
  getActiveChannels,
  saveSnapshot,
  updateChannelState,
  createSyncJob,
  updateSyncJobProgress,
  finalizeSyncJob,
  getExistingGroupPost,
  upsertPostWithStatus,
  saveMentions,
  updateChannelTitle,
  DEFAULT_RETENTION_DAYS,
  cleanupOldPostSnapshots,
  cleanupOldPostEngagementHours,
  cleanupOldPostImages,
  cleanupOldSnapshots,
  cleanupOldFraudSignals,
  cleanupOldSyncJobs,
} from './persister';
import { evaluateAndSaveChannelFraudSignals } from './fraud-evaluator';
import { detectAd } from '../lib/adDetector';
import { detectContentType } from '../lib/contentType';
import { readMessageContent } from './message-content';
import { parseMessageReactions } from './message-reactions';
import { extractPostMentions, type PostMention } from './post-mentions';
import { savePostImage } from './post-image';
import {
  sendTelegramRuleAlert,
  handleChannelError,
  isTelegramSessionAuthError,
} from './retry-policy';

export { TelegramTimeoutError };
export { runAdReachCycle, isDeletedTelegramMessage, AD_REACH_CHECKPOINTS } from './ad-reach';

interface ResolvedTelegramChannelEntity {
  className?: string;
  id?: string;
  username?: string;
  title?: string;
  firstName?: string;
  megagroup?: boolean;
  participantsCount?: number;
}

interface FullChannelResponse {
  fullChat?: { participantsCount?: number };
}

const MAX_MESSAGES_PER_CYCLE = 2000;

// Only a hint for the next pass. After a restart the unchanged DB cursor is safe to replay.
const pendingHistory = new Map<number, {
  base: bigint | null;
  backfill: boolean;
  offsetId: number;
  throughId: bigint;
}>();

function channelEntityFields(value: unknown): ResolvedTelegramChannelEntity {
  if (value === null || typeof value !== 'object') return {};
  const id = 'id' in value ? value.id : undefined;
  return {
    className: 'className' in value && typeof value.className === 'string' ? value.className : undefined,
    id: id === null || id === undefined ? undefined : String(id),
    username: 'username' in value && typeof value.username === 'string' ? value.username : undefined,
    title: 'title' in value && typeof value.title === 'string' ? value.title : undefined,
    firstName: 'firstName' in value && typeof value.firstName === 'string' ? value.firstName : undefined,
    megagroup: 'megagroup' in value && typeof value.megagroup === 'boolean' ? value.megagroup : undefined,
    participantsCount: 'participantsCount' in value && typeof value.participantsCount === 'number'
      ? value.participantsCount : undefined,
  };
}

function fullChannelFields(value: unknown): FullChannelResponse {
  if (value === null || typeof value !== 'object' || !('fullChat' in value)) return {};
  const fullChat = value.fullChat;
  if (fullChat === null || typeof fullChat !== 'object' || !('participantsCount' in fullChat)) return {};
  return { fullChat: {
    participantsCount: typeof fullChat.participantsCount === 'number' ? fullChat.participantsCount : undefined,
  } };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || String(error);
  if (error !== null && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message || String(error);
  }
  return String(error);
}

let activeSyncJobId: number | null = null;

export function getActiveSyncJobId(): number | null {
  return activeSyncJobId;
}

export async function addChannelByInput(input: string, isMine = false) {
  const client = await getTelegramClient();
  const entity = channelEntityFields(await resolveChannelEntity(client, input));

  if ((entity.className !== 'Channel' && entity.className !== 'Chat') || !entity.id) {
    throw new Error('Указанный ресурс не является каналом или группой Telegram');
  }

  const tgId = BigInt(entity.id);
  const parsedInput = parseChannelIdentifier(input);
  const username = entity.username || (parsedInput.type === 'username' ? parsedInput.value : null);
  const title = entity.title || entity.firstName || 'Без названия';
  const type = entity.megagroup || entity.className === 'Chat' ? 'group' : 'channel';

  return await addChannelToDb({ tgId, username, title, type, isMine });
}

interface AlbumGroupState {
  messageId: bigint;
  text: string | null;
  views: number | null;
  reactions: number | null;
  forwards: number | null;
  comments: number | null;
  isAd: boolean;
}

interface AlbumMentionsBatchState {
  hasRootInBatch: boolean;
  hasUnavailableContent: boolean;
  mentionsByKey: Map<string, PostMention>;
}

function albumMentionKey(mention: PostMention): string {
  if (mention.type === 'forward') {
    return `forward:${mention.targetTgId?.toString() ?? ''}`;
  }
  return `${mention.type}:${(mention.targetUsername ?? '').toLowerCase()}:${mention.targetTgId?.toString() ?? ''}`;
}

type CollectionChannel = { id: number; title: string; username: string | null; tgId: bigint | null; lastMessageId: bigint | null };

async function fetchMessageBatch(
  client: TelegramClient,
  entity: Api.TypeEntityLike,
  identifier: string,
  channel: CollectionChannel,
  isBackfill: boolean,
  startTime: number,
  signal?: AbortSignal,
) {
  const previous = pendingHistory.get(channel.id);
  const resume = previous && previous.base === channel.lastMessageId && previous.backfill === isBackfill
    ? previous : undefined;
  let maxMessageId = resume?.throughId ?? channel.lastMessageId ?? 0n;
  const thirtyDaysAgoSec = Math.floor(startTime / 1000) - 30 * 86400;
  const limit = isBackfill ? 1000 : 200;
  const messages = new Map<number, Api.Message>();
  let offsetId: number | undefined;
  let pendingOffset: number | undefined;
  for (let fetched = 0; fetched < MAX_MESSAGES_PER_CYCLE; fetched += limit) {
    signal?.throwIfAborted();
    const options = offsetId === undefined ? { limit } : { limit, offsetId };
    const page = await fetchChannelMessages(client, entity, options, identifier);
    if (!page.length) {
      if (fetched === 0) pendingOffset = resume?.offsetId;
      break;
    }

    // Service messages also count towards the page size and its lower boundary.
    let minId = Infinity;
    let oldest = Infinity;
    for (const msg of page) {
      if (!msg || !Number.isSafeInteger(msg.id) || msg.id <= 0) continue;
      minId = Math.min(minId, msg.id);
      if (!Number.isFinite(msg.date)) continue;
      oldest = Math.min(oldest, msg.date);
      if (isBackfill && msg.date < thirtyDaysAgoSec) continue;
      if (msg.action && msg.action.className !== 'MessageActionEmpty') continue;
      if (!messages.has(msg.id)) messages.set(msg.id, msg);
      // During catch-up a new gap may separate the fresh page from the previous head.
      if ((!resume || msg.id < resume.offsetId) && msg.id > maxMessageId) maxMessageId = BigInt(msg.id);
    }
    if (minId >= (offsetId ?? Infinity)) throw new Error('Telegram history offset did not advance');
    if (page.length < limit || minId === 1) break;
    const needsMore = isBackfill
      ? oldest >= thirtyDaysAgoSec
      : channel.lastMessageId !== null && channel.lastMessageId > 0n && minId > channel.lastMessageId;
    if (!needsMore) break;

    // Always refresh the head, then resume the older range already partly stored.
    offsetId = fetched === 0 && resume ? Math.min(resume.offsetId, minId) : minId;
    if (fetched + limit === MAX_MESSAGES_PER_CYCLE) {
      pendingOffset = offsetId;
      logger.warn('Channel history limit reached', { channelId: channel.id, limit: MAX_MESSAGES_PER_CYCLE, isBackfill });
    }
  }
  const sortedMessages = Array.from(messages.values()).sort((left, right) => left.id - right.id);
  return { sortedMessages, maxMessageId, pendingOffset };
}

export async function collectChannelData(
  client: TelegramClient,
  channel: CollectionChannel,
  isBackfill = false,
  signal?: AbortSignal,
): Promise<{ snapshotsAdded: number; postsAdded: number; durationMs: number; interrupted: boolean }> {
  signal?.throwIfAborted();
  const startTime = Date.now();
  const identifier = channel.username || (channel.tgId ? channel.tgId.toString() : null);
  if (!identifier) throw new Error(`Channel ${channel.id} has neither username nor tgId`);

  const entity = await resolveChannelEntity(client, identifier);
  const entityFields = channelEntityFields(entity);

  // 1. Collect participants count (FullChannel)
  let participantsCount: number | null = null;
  try {
    const full = fullChannelFields(await fetchFullChannel(client, entity, identifier));
    participantsCount = full.fullChat?.participantsCount ?? null;

    if (entityFields.title && entityFields.title !== channel.title) {
      await updateChannelTitle(channel.id, entityFields.title);
    }
  } catch (err: unknown) {
    if (err instanceof TelegramTimeoutError || isTelegramSessionAuthError(err)) throw err;
    logger.warn('Could not fetch FullChannel', { channelId: channel.id, title: channel.title }, err);
    if (entityFields.participantsCount) {
      participantsCount = entityFields.participantsCount;
    }
  }

  let snapshotsAdded = 0;
  if (participantsCount !== null && participantsCount !== undefined) {
    await saveSnapshot(channel.id, participantsCount);
    snapshotsAdded = 1;
  }

  // 2. Collect Posts
  let postsAdded = 0;
  const result = (interrupted: boolean) => ({
    snapshotsAdded, postsAdded, durationMs: Date.now() - startTime, interrupted,
  });
  const { sortedMessages, maxMessageId, pendingOffset } = await fetchMessageBatch(
    client, entity, identifier, channel, isBackfill, startTime, signal,
  );
  const lastGroupMessageId = new Map<bigint, bigint>();
  for (const msg of sortedMessages) {
    if (msg.groupedId) {
      lastGroupMessageId.set(BigInt(msg.groupedId.toString()), BigInt(msg.id));
    }
  }
  const groupPostsInBatch = new Map<bigint, AlbumGroupState>();
  const albumMentionsInBatch = new Map<bigint, AlbumMentionsBatchState>();

  for (const msg of sortedMessages) {
    if (signal?.aborted) return result(true);
    const msgDateSec = msg.date;

    const messageId = BigInt(msg.id);
    const publishedAt = new Date(msgDateSec * 1000);
    const views = typeof msg.views === 'number' ? msg.views : null;
    const content = await readMessageContent(
      msg,
      () => client.getRichMessage(entity, msg.id),
      { channelId: channel.id, messageId: msg.id },
    );
    const text = content.text;
    const forwards = typeof msg.forwards === 'number' ? msg.forwards : null;
    const comments = msg.replies && typeof msg.replies.replies === 'number' ? msg.replies.replies : null;
    const groupedId = msg.groupedId ? BigInt(msg.groupedId.toString()) : null;

    let parsedReactions: ReturnType<typeof parseMessageReactions> = { reactions: null, reactionBreakdown: null };
    try {
      parsedReactions = parseMessageReactions(msg.reactions);
    } catch (error) {
      logger.warn('Could not read Telegram reactions', { channelId: channel.id, messageId: msg.id }, error);
    }

    let existingGroupPost: AlbumGroupState | null = null;
    let targetMessageId = messageId;
    if (groupedId) {
      const persistedGroupPost = await getExistingGroupPost(channel.id, groupedId);
      const batchGroupPost = groupPostsInBatch.get(groupedId) ?? null;
      existingGroupPost = persistedGroupPost
        ? {
            messageId: persistedGroupPost.messageId,
            text: batchGroupPost?.text ?? persistedGroupPost.text,
            views:
              batchGroupPost?.views != null && persistedGroupPost.views != null
                ? Math.max(batchGroupPost.views, persistedGroupPost.views)
                : (batchGroupPost?.views ?? persistedGroupPost.views),
            reactions: batchGroupPost?.reactions ?? persistedGroupPost.reactions,
            forwards: batchGroupPost?.forwards ?? persistedGroupPost.forwards,
            comments: batchGroupPost?.comments ?? persistedGroupPost.comments,
            isAd: Boolean(batchGroupPost?.isAd || persistedGroupPost.isAd),
          }
        : batchGroupPost;
      if (existingGroupPost) targetMessageId = existingGroupPost.messageId;
    }
    const isAlbumChild = targetMessageId !== messageId;

    const hasExistingGroupText = Boolean(existingGroupPost?.text?.trim());
    const postText = isAlbumChild && hasExistingGroupText ? null : text;
    const postViews =
      isAlbumChild && existingGroupPost?.views != null && (views === null || views <= existingGroupPost.views)
        ? null
        : views;
    const hasExistingGroupReactions = (existingGroupPost?.reactions ?? 0) > 0;
    const childHasPositiveReactions = (parsedReactions.reactions ?? 0) > 0;
    const postReactions = isAlbumChild
      ? (!hasExistingGroupReactions && childHasPositiveReactions ? parsedReactions.reactions : null)
      : parsedReactions.reactions;
    const postReactionBreakdown = isAlbumChild
      ? (!hasExistingGroupReactions && childHasPositiveReactions ? parsedReactions.reactionBreakdown : null)
      : parsedReactions.reactionBreakdown;
    const postComments = isAlbumChild
      ? ((existingGroupPost?.comments ?? 0) === 0 && comments !== null && comments > 0 ? comments : null)
      : comments;
    const postForwards = isAlbumChild
      ? ((existingGroupPost?.forwards ?? 0) === 0 && forwards !== null && forwards > 0 ? forwards : null)
      : forwards;

    const adDetection = detectAd(postText);
    const detectedIsAd = adDetection.isAd || adDetection.isPartner;
    const isAd = !content.available
      ? undefined
      : isAlbumChild
        ? (detectedIsAd ? true : undefined)
        : groupedId && !postText && existingGroupPost
          ? undefined
          : detectedIsAd;
    const contentType = isAlbumChild ? undefined : detectContentType(msg);

    const { post, created } = await upsertPostWithStatus({
      channelId: channel.id,
      messageId: targetMessageId,
      publishedAt,
      views: postViews,
      reactions: postReactions,
      reactionBreakdown: postReactionBreakdown,
      comments: postComments,
      forwards: postForwards,
      text: postText,
      groupedId,
      subscribersAtPublish: participantsCount,
      isAd,
      contentType,
    });

    if (groupedId) {
      groupPostsInBatch.set(groupedId, {
        messageId: targetMessageId,
        text: postText ?? existingGroupPost?.text ?? post.text ?? null,
        views: postViews ?? existingGroupPost?.views ?? post.views ?? null,
        reactions: postReactions ?? existingGroupPost?.reactions ?? post.reactions ?? null,
        forwards: postForwards ?? existingGroupPost?.forwards ?? post.forwards ?? null,
        comments: postComments ?? existingGroupPost?.comments ?? post.comments ?? null,
        isAd: Boolean(isAd ?? existingGroupPost?.isAd ?? post.isAd),
      });
    }

    if (!groupedId) {
      if (content.available) {
        const extractedMentions = extractPostMentions(msg, postText, channel.username);
        await saveMentions(post.id, channel.id, extractedMentions, { publishedAt: post.publishedAt });
      }
    } else {
      const albumState = albumMentionsInBatch.get(groupedId) ?? {
        hasRootInBatch: false,
        hasUnavailableContent: false,
        mentionsByKey: new Map<string, PostMention>(),
      };
      if (!isAlbumChild) {
        albumState.hasRootInBatch = true;
      }
      if (!content.available) {
        albumState.hasUnavailableContent = true;
      } else {
        const extractedMentions = extractPostMentions(msg, text, channel.username);
        for (const mention of extractedMentions) {
          const key = albumMentionKey(mention);
          const previous = albumState.mentionsByKey.get(key);
          if (!previous) {
            albumState.mentionsByKey.set(key, { ...mention });
          } else if (previous.targetMessageId === undefined && mention.targetMessageId !== undefined) {
            albumState.mentionsByKey.set(key, { ...previous, targetMessageId: mention.targetMessageId });
          }
        }
      }
      albumMentionsInBatch.set(groupedId, albumState);

      if (lastGroupMessageId.get(groupedId) === messageId) {
        const albumMentions = [...albumState.mentionsByKey.values()];
        if (albumState.hasRootInBatch && !albumState.hasUnavailableContent) {
          await saveMentions(post.id, channel.id, albumMentions, { publishedAt: post.publishedAt });
        } else if (albumMentions.length > 0) {
          await saveMentions(post.id, channel.id, albumMentions, { preserveExisting: true, publishedAt: post.publishedAt });
        }
      }
    }

    if (created) postsAdded++;
    if (signal?.aborted) return result(true);
    // Avoid re-downloading rotated thumbnails when refreshing older messages on quiet channels.
    const imagePublishedAt = post.publishedAt instanceof Date ? post.publishedAt : publishedAt;
    if (imagePublishedAt.getTime() >= startTime - DEFAULT_RETENTION_DAYS * 24 * 60 * 60 * 1000) {
      try {
        await savePostImage(client, msg, post.id);
      } catch {
        logger.warn('Could not save Telegram post image', { channelId: channel.id, messageId: msg.id });
      }
    }
  }

  // 3. Update channel state
  if (pendingOffset !== undefined) {
    pendingHistory.set(channel.id, {
      base: channel.lastMessageId, backfill: isBackfill, offsetId: pendingOffset, throughId: maxMessageId,
    });
  } else {
    await updateChannelState(channel.id, maxMessageId, channel.lastMessageId);
    pendingHistory.delete(channel.id);
  }

  return result(false);
}

export async function runCollectCycle(signal?: AbortSignal): Promise<{
  totalChannels: number;
  successCount: number;
  errorCount: number;
  totalPosts: number;
  totalSnapshots: number;
  durationMs: number;
}> {
  const cycleStartTime = Date.now();
  logger.info('Starting collection cycle');

  const activeChannels = await getActiveChannels();
  logger.info('Found active channels to monitor', { activeChannelsCount: activeChannels.length });

  const job = await createSyncJob(activeChannels.length);
  const syncJobId = job.id;
  activeSyncJobId = syncJobId;

  let successCount = 0;
  let errorCount = 0;
  let totalPosts = 0;
  let totalSnapshots = 0;
  let fatalError: string | null = null;
  let interrupted = false;
  const channelFailures: SyncChannelFailure[] = [];

  try {
    if (signal?.aborted) {
      interrupted = true;
      throw new Error('Collection interrupted before connecting');
    }
    let client: TelegramClient;
    try {
      client = await getTelegramClient();
    } catch (err: unknown) {
      fatalError = errorMessage(err);
      throw err;
    }

    for (const channel of activeChannels) {
      if (signal?.aborted) {
        interrupted = true;
        break;
      }
      try {
        logger.info('Processing channel', { title: channel.title, username: channel.username, tgId: channel.tgId, id: channel.id });
        const isInitial = !channel.lastCollectedAt;
        const result = await collectChannelData(client, channel, isInitial, signal);

        totalPosts += result.postsAdded;
        totalSnapshots += result.snapshotsAdded;
        if (result.interrupted) {
          interrupted = true;
          break;
        }
        successCount++;

        if (syncJobId) {
          await updateSyncJobProgress(syncJobId, successCount, undefined, totalPosts).catch((dbErr) => logger.error('SyncJob update failed', undefined, dbErr));
        }

        let materialized = true;
        await materializeDailyMetrics(channel.id, 30).catch((err) => {
          materialized = false;
          logger.error('Materialization failed', { title: channel.title }, err);
        });

        if (materialized && process.env.TELEGRAM_BOT_TOKEN?.trim()) {
          try {
            await checkChannelAlertRules(channel.id, () => calculateChannelMetrics(channel.id), sendTelegramRuleAlert);
          } catch {
            logger.warn('Alert rule evaluation failed', { channelId: channel.id });
          }
        }

        await evaluateAndSaveChannelFraudSignals(channel);

        logger.info('Channel processed successfully', { title: channel.title, durationMs: result.durationMs, snapshotsAdded: result.snapshotsAdded, postsAdded: result.postsAdded });
      } catch (err: unknown) {
        if (signal?.aborted && err === signal.reason) {
          interrupted = true;
          break;
        }
        if (isTelegramSessionAuthError(err)) {
          fatalError = `Telegram session authorization failed: ${errorMessage(err)}`;
          logger.error('Fatal Telegram session auth error; aborting collection cycle without penalizing channels', {
            channelId: channel.id,
            title: channel.title,
          }, new Error(fatalError));
          await disconnectTelegramClient().catch(() => logger.warn('Could not disconnect unauthorized Telegram client'));
          break;
        }

        errorCount++;
        channelFailures.push({ channelId: channel.id, message: errorMessage(err) });
        if (syncJobId) {
          await updateSyncJobProgress(syncJobId, undefined, errorCount, undefined).catch((dbErr) => logger.error('SyncJob update failed', undefined, dbErr));
        }

        await handleChannelError(channel, err instanceof Error ? err : new Error(errorMessage(err)));

        if (signal?.aborted) {
          interrupted = true;
          break;
        }

        if (err instanceof TelegramTimeoutError) {
          logger.warn('TelegramTimeoutError detected. Attempting to force reconnect client to recover dead socket');
          try {
            await disconnectTelegramClient();
            client = await getTelegramClient();
            logger.info('Client reconnected successfully after timeout');
          } catch (reconnectErr: unknown) {
            fatalError = `Failed to reconnect client after timeout: ${errorMessage(reconnectErr)}`;
            logger.error('Fatal reconnect error. Aborting cycle', undefined, new Error(fatalError));
            break;
          }
        }
      }
    }
  } catch (err: unknown) {
    if (signal?.aborted) interrupted = true;
    else if (!fatalError) fatalError = errorMessage(err);
  } finally {
    const durationMs = Date.now() - cycleStartTime;
    if (signal?.aborted && successCount + errorCount < activeChannels.length) interrupted = true;
    const errorSummary = formatSyncJobErrorSummary(fatalError, channelFailures, collectSensitiveEnvSecrets());
    try {
      await finalizeSyncJob(syncJobId, durationMs, successCount, errorCount, activeChannels.length, totalPosts, fatalError, interrupted, errorSummary)
        .catch((err) => logger.error('Final SyncJob update failed', undefined, err));
    } finally {
      activeSyncJobId = null;
    }

    if (!signal?.aborted) {
      await cleanupOldPostSnapshots()
        .then(deleted => {
          if (deleted > 0) logger.info('Old post snapshots removed', { deleted });
        })
        .catch(error => logger.warn('Post snapshot cleanup failed', undefined, error));
      await cleanupOldPostEngagementHours()
        .then(deleted => {
          if (deleted > 0) logger.info('Old hourly engagement removed', { deleted });
        })
        .catch(error => logger.warn('Hourly engagement cleanup failed', undefined, error));
      await cleanupOldPostImages()
        .then(deleted => {
          if (deleted > 0) logger.info('Old post images removed', { deleted });
        })
        .catch(error => logger.warn('Post image cleanup failed', undefined, error));
      await cleanupOldSnapshots()
        .then(deleted => {
          if (deleted > 0) logger.info('Old channel snapshots removed', { deleted });
        })
        .catch(error => logger.warn('Channel snapshot cleanup failed', undefined, error));
      await cleanupOldFraudSignals()
        .then(deleted => {
          if (deleted > 0) logger.info('Old fraud signals removed', { deleted });
        })
        .catch(error => logger.warn('Fraud signal cleanup failed', undefined, error));
      await cleanupOldSyncJobs()
        .then(deleted => {
          if (deleted > 0) logger.info('Old sync jobs removed', { deleted });
        })
        .catch(error => logger.warn('Sync job cleanup failed', undefined, error));
    }
    await invalidateWebCacheBestEffort();

    logger.info('Cycle completed', { durationMs, successCount, errorCount, totalSnapshots, totalPosts });
  }

  const durationMs = Date.now() - cycleStartTime;
  return {
    totalChannels: activeChannels.length,
    successCount,
    errorCount,
    totalPosts,
    totalSnapshots,
    durationMs,
  };
}
