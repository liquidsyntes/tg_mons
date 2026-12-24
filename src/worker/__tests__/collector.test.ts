import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

const db = vi.hoisted(() => ({
  activeChannels: vi.fn(),
  syncJobFindMany: vi.fn(),
  syncJobUpdate: vi.fn(),
  syncJobDeleteMany: vi.fn(),
  snapshotFindMany: vi.fn(),
  snapshotDeleteMany: vi.fn(),
  postFindMany: vi.fn(),
  postUpsert: vi.fn(),
  postFindFirst: vi.fn(),
  postFindUnique: vi.fn(),
  postImageDeleteMany: vi.fn(),
  engagementUpsert: vi.fn(),
  engagementFindMany: vi.fn(),
  engagementDeleteMany: vi.fn(),
  postSnapshotFindFirst: vi.fn(),
  postSnapshotCreate: vi.fn(),
  postSnapshotFindMany: vi.fn(),
  postSnapshotDeleteMany: vi.fn(),
  fraudFindMany: vi.fn(),
  fraudFindFirst: vi.fn(),
  fraudUpdate: vi.fn(),
  fraudCreate: vi.fn(),
  fraudDeleteMany: vi.fn(),
  mentionFindMany: vi.fn(),
  mentionDeleteMany: vi.fn(),
  mentionCreateMany: vi.fn(),
  transaction: vi.fn(),
}));

// Keep persistence and retry tests isolated from the database and Telegram.
vi.mock('@/lib/prisma', () => {
  const fraudSignal = {
    findMany: db.fraudFindMany,
    findFirst: db.fraudFindFirst,
    update: db.fraudUpdate,
    create: db.fraudCreate,
    deleteMany: db.fraudDeleteMany,
  };
  return { prisma: {
    channel: { findUnique: vi.fn(), findMany: db.activeChannels, update: vi.fn() },
    syncJob: { findMany: db.syncJobFindMany, updateMany: db.syncJobUpdate, deleteMany: db.syncJobDeleteMany },
    snapshot: { findFirst: vi.fn(), findMany: db.snapshotFindMany, create: vi.fn(), deleteMany: db.snapshotDeleteMany },
    post: { findMany: db.postFindMany, count: vi.fn(), upsert: db.postUpsert,
      findFirst: db.postFindFirst, findUnique: db.postFindUnique },
    postImage: { deleteMany: db.postImageDeleteMany },
    postEngagementHour: { upsert: db.engagementUpsert, findMany: db.engagementFindMany,
      deleteMany: db.engagementDeleteMany },
    postSnapshot: {
      findFirst: db.postSnapshotFindFirst,
      create: db.postSnapshotCreate,
      findMany: db.postSnapshotFindMany,
      deleteMany: db.postSnapshotDeleteMany,
    },
    mention: { findMany: db.mentionFindMany, deleteMany: db.mentionDeleteMany, createMany: db.mentionCreateMany },
    channelMetricDaily: { upsert: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    fraudSignal,
    $transaction: db.transaction,
  },
  };
});

import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import bigInt from 'big-integer';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import * as metrics from '@/lib/materialize';
import { collectChannelData, runCollectCycle } from '../collector';
import * as telegram from '../client';
import * as images from '../post-image';
import { withRateLimitAndRetry, sleep } from '@/worker/fetcher';
import {
  cleanupOldFraudSignals,
  cleanupOldPostEngagementHours,
  cleanupOldPostImages,
  cleanupOldPostSnapshots,
  cleanupOldSnapshots,
  cleanupOldSyncJobs,
  getExistingGroupPost,
  saveFraudSignal,
  saveMentions,
  upsertPostWithStatus,
} from '@/worker/persister';

describe('withRateLimitAndRetry', () => {
  it('returns result on first success', async () => {
    const fn = vi.fn().mockResolvedValue('success');
    const result = await withRateLimitAndRetry(fn, 3);
    expect(result).toBe('success');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries on FLOOD_WAIT error', async () => {
    const floodError = Object.assign(new Error('FLOOD_WAIT_2'), { errorMessage: 'FLOOD_WAIT_2', seconds: 0 });

    const fn = vi.fn()
      .mockRejectedValueOnce(floodError)
      .mockResolvedValueOnce('success-after-retry');

    const result = await withRateLimitAndRetry(fn, 3);
    expect(result).toBe('success-after-retry');
    expect(fn).toHaveBeenCalledTimes(2);
  }, 10000);

  it('throws after max retries exceeded', async () => {
    const floodError = Object.assign(new Error('FLOOD_WAIT_1'), { errorMessage: 'FLOOD_WAIT_1', seconds: 0 });

    const fn = vi.fn().mockRejectedValue(floodError);

    await expect(withRateLimitAndRetry(fn, 2)).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(2);
  }, 10000);

  it('throws non-FLOOD_WAIT errors immediately', async () => {
    const regularError = new Error('Some other error');
    const fn = vi.fn().mockRejectedValue(regularError);

    await expect(withRateLimitAndRetry(fn, 3)).rejects.toThrow('Some other error');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('sleep', () => {
  it('resolves after specified milliseconds', async () => {
    const start = Date.now();
    await sleep(50);
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(40); // allow small variance
  });
});

const now = new Date('2026-10-17T12:00:00.000Z');

describe('collector persistence policy', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.clearAllMocks();
    db.syncJobFindMany.mockResolvedValue([]);
    db.syncJobDeleteMany.mockResolvedValue({ count: 0 });
    db.snapshotFindMany.mockResolvedValue([]);
    db.snapshotDeleteMany.mockResolvedValue({ count: 0 });
    db.postFindMany.mockResolvedValue([]);
    db.postUpsert.mockResolvedValue({ id: 7 });
    db.postFindFirst.mockResolvedValue(null);
    db.postFindUnique.mockResolvedValue(null);
    db.postImageDeleteMany.mockResolvedValue({ count: 0 });
    db.engagementFindMany.mockResolvedValue([]);
    db.engagementDeleteMany.mockResolvedValue({ count: 0 });
    db.postSnapshotFindFirst.mockResolvedValue(null);
    db.postSnapshotFindMany.mockResolvedValue([]);
    db.postSnapshotDeleteMany.mockResolvedValue({ count: 0 });
    db.fraudFindMany.mockResolvedValue([]);
    db.fraudFindFirst.mockResolvedValue(null);
    db.fraudDeleteMany.mockResolvedValue({ count: 0 });
    db.mentionFindMany.mockResolvedValue([]);
    db.mentionDeleteMany.mockResolvedValue({ count: 0 });
    db.mentionCreateMany.mockResolvedValue({ count: 0 });
    db.transaction.mockImplementation(async (callback: (tx: object) => Promise<unknown>) => callback({
      post: { findUnique: db.postFindUnique, upsert: db.postUpsert },
      postEngagementHour: { upsert: db.engagementUpsert },
      mention: {
        findMany: db.mentionFindMany,
        deleteMany: db.mentionDeleteMany,
        createMany: db.mentionCreateMany,
      },
      fraudSignal: {
        findFirst: db.fraudFindFirst,
        update: db.fraudUpdate,
        create: db.fraudCreate,
        deleteMany: db.fraudDeleteMany,
      },
    }));
  });
  afterEach(() => vi.useRealTimers());

  describe('channel history pagination', () => {
    const channel = { id: 1, title: 'Test', username: 'source_channel', tgId: 1n, lastMessageId: 100n };
    const peerId = new Api.PeerChannel({ channelId: bigInt(1) });
    const date = now.getTime() / 1000;
    const page = (top: number, size: number) => Array.from({ length: size }, (_, i) =>
      new Api.Message({ id: top - i, message: 'Test', date, peerId }));
    const getMessages = vi.fn<TelegramClient['getMessages']>();
    const client = Object.assign(new TelegramClient(new StringSession(''), 1, 'test', {}), {
      getEntity: vi.fn().mockResolvedValue(peerId),
      invoke: vi.fn().mockResolvedValue({}),
      getMessages,
    });

    beforeEach(() => {
      getMessages.mockReset();
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    async function collect(backfill = false, signal?: AbortSignal) {
      const [result] = await Promise.all([collectChannelData(client, channel, backfill, signal), vi.runAllTimersAsync()]);
      return result;
    }

    it.each([false, true])('reaches ID 100 and deduplicates overlapping pages (split album: %s)', async splitAlbum => {
      const head = page(550, 200);
      const middle = page(350, 200);
      if (splitAlbum) head[199].groupedId = middle[0].groupedId = bigInt(77);
      getMessages.mockResolvedValueOnce(head).mockResolvedValueOnce(middle)
        .mockResolvedValueOnce([middle[199], ...page(150, 51)]);
      const saved = new Set([100n]);
      db.postFindUnique.mockImplementation(({ where }) =>
        saved.has(where.channelId_messageId.messageId) ? {} : null);
      db.postUpsert.mockImplementation(({ create }) => {
        saved.add(create.messageId);
        return { id: Number(create.messageId) };
      });

      const result = await collect();

      expect(getMessages.mock.calls.map(([, options]) => options)).toEqual([
        { limit: 200 }, { limit: 200, offsetId: 351 }, { limit: 200, offsetId: 151 },
      ]);
      expect(db.postUpsert.mock.calls.map(([args]) => args.create.messageId)).toEqual(
        Array.from({ length: 451 }, (_, i) => BigInt(splitAlbum && i + 100 === 351 ? 350 : i + 100)),
      );
      expect(result.postsAdded).toBe(splitAlbum ? 449 : 450);
      expect(prisma.channel.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ lastMessageId: 550n }),
      }));
    });

    it('includes the exact 30-day boundary and stops after crossing it during backfill', async () => {
      const older = page(1500, 1000);
      older.forEach((msg, i) => { msg.date = date - 30 * 86400 - (i > 0 ? 1 : 0); });
      getMessages.mockResolvedValueOnce(page(2500, 1000)).mockResolvedValueOnce(older);

      expect((await collect(true)).postsAdded).toBe(1001);
      expect(getMessages).toHaveBeenNthCalledWith(2, peerId, { limit: 1000, offsetId: 1501 });
      expect(db.postUpsert.mock.calls[0][0].create.messageId).toBe(1500n);
    });

    it('uses the oldest raw date even if the first page ends with a service message', async () => {
      const head = page(1800, 1000);
      head[999].date = date - 30 * 86400 - 1;
      head[999].action = new Api.MessageActionPinMessage();
      getMessages.mockResolvedValueOnce(head);
      expect((await collect(true)).postsAdded).toBe(999);
      expect(getMessages).toHaveBeenCalledOnce();
    });

    it('bounds catch-up and resumes below the saved range without skipping a newer gap', async () => {
      const warn = vi.spyOn(logger, 'warn');
      let latest = 2300;
      getMessages.mockImplementation(async (_, options) => {
        const top = options?.offsetId ? options.offsetId - 1 : latest;
        return page(top, Math.min(top, 200));
      });

      expect((await collect()).postsAdded).toBe(2000);
      expect(getMessages).toHaveBeenCalledTimes(10);
      expect(warn).toHaveBeenCalledWith('Channel history limit reached', expect.objectContaining({ channelId: 1 }));
      expect(prisma.channel.update).not.toHaveBeenCalled();

      latest = 2600;
      await collect();
      expect(getMessages).toHaveBeenNthCalledWith(11, peerId, { limit: 200 });
      expect(getMessages).toHaveBeenNthCalledWith(12, peerId, { limit: 200, offsetId: 301 });
      expect(prisma.channel.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ lastMessageId: 2300n }),
      }));
    });

    it('keeps the cursor on a failed second page and retries from the head', async () => {
      getMessages.mockResolvedValueOnce(page(350, 200)).mockRejectedValueOnce(new Error('Offline'));
      await expect(collect()).rejects.toThrow('Offline');
      expect(prisma.channel.update).not.toHaveBeenCalled();
      expect(db.postUpsert).not.toHaveBeenCalled();

      getMessages.mockResolvedValueOnce(page(350, 200)).mockResolvedValueOnce([]);
      expect((await collect()).postsAdded).toBe(200);
      expect(getMessages).toHaveBeenNthCalledWith(3, peerId, { limit: 200 });
    });

    it('retains the cursor on an empty response', async () => {
      getMessages.mockResolvedValueOnce([]);
      expect((await collect()).postsAdded).toBe(0);
      expect(prisma.channel.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ lastMessageId: 100n }),
      }));
    });

    it('stops before the next page on cancellation without committing a partial history', async () => {
      const controller = new AbortController();
      getMessages.mockImplementationOnce(async () => {
        controller.abort();
        return page(550, 200);
      });
      await expect(collect(false, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
      expect(getMessages).toHaveBeenCalledOnce();
      expect(prisma.channel.update).not.toHaveBeenCalled();
      expect(db.postUpsert).not.toHaveBeenCalled();
    });

    it('keeps a saved post and skips its image if shutdown starts during persistence', async () => {
      const controller = new AbortController();
      const image = vi.spyOn(images, 'savePostImage');
      getMessages.mockResolvedValueOnce(page(150, 50));
      db.postUpsert.mockImplementationOnce(() => {
        controller.abort();
        return { id: 101 };
      });

      expect(await collect(false, controller.signal)).toMatchObject({ interrupted: true, postsAdded: 1 });
      expect(image).not.toHaveBeenCalled();
      expect(prisma.channel.update).not.toHaveBeenCalled();
    });

    it('skips savePostImage for messages older than 90 days during refresh', async () => {
      const image = vi.spyOn(images, 'savePostImage').mockResolvedValue(undefined);
      const oldMsg = new Api.Message({
        id: 101,
        message: 'Старый пост',
        date: Math.floor(now.getTime() / 1000) - 91 * 86400,
        peerId,
      });
      getMessages.mockResolvedValueOnce([oldMsg]);

      await collect();

      expect(image).not.toHaveBeenCalled();
    });

    it('runs all cleanup routines after normal cycle and isolates cleanup failures', async () => {
      vi.stubEnv('WEB_INTERNAL_URL', '');
      vi.stubEnv('TELEGRAM_BOT_TOKEN', '');
      const warn = vi.spyOn(logger, 'warn');
      vi.spyOn(telegram, 'getTelegramClient').mockResolvedValue(client);
      vi.spyOn(metrics, 'materializeDailyMetrics').mockResolvedValue(undefined);
      db.activeChannels.mockResolvedValue([channel]);
      db.syncJobUpdate.mockResolvedValue({ count: 1 });
      db.transaction.mockImplementationOnce(async (callback: (tx: object) => Promise<unknown>) => callback({
        $queryRaw: async () => [{ acquired: true }],
        syncJob: { updateMany: vi.fn(), findFirst: vi.fn(), create: async () => ({ id: 10 }) },
      }));
      getMessages.mockResolvedValueOnce([]);
      db.postFindMany.mockImplementation(async (args?: { where?: { image?: unknown } }) => {
        if (args?.where && 'image' in args.where) {
          throw new Error('image cleanup db error');
        }
        return [];
      });
      db.fraudFindMany.mockResolvedValueOnce([{ id: 33 }]);
      db.fraudDeleteMany.mockResolvedValueOnce({ count: 1 });
      db.syncJobFindMany.mockResolvedValueOnce([{ id: 44 }]);
      db.syncJobDeleteMany.mockResolvedValueOnce({ count: 1 });

      const [result] = await Promise.all([runCollectCycle(), vi.runAllTimersAsync()]);

      expect(result).toMatchObject({ successCount: 1, errorCount: 0 });
      expect(warn).toHaveBeenCalledWith('Post image cleanup failed', undefined, expect.any(Error));
      expect(db.postSnapshotFindMany).toHaveBeenCalledOnce();
      expect(db.engagementFindMany).toHaveBeenCalledOnce();
      expect(db.snapshotFindMany).toHaveBeenCalledOnce();
      expect(db.fraudDeleteMany).toHaveBeenCalledWith({
        where: { id: { in: [33] }, detectedAt: { lt: expect.any(Date) } },
      });
      expect(db.syncJobDeleteMany).toHaveBeenCalledWith({
        where: { id: { in: [44] }, status: { not: 'RUNNING' }, startedAt: { lt: expect.any(Date) } },
      });
    });

    it.each([[0, 'FAILED'], [1, 'PARTIAL']] as const)(
      'stops between messages without penalizing the channel after %i completed channels (%s)',
      async (completed, status) => {
        vi.stubEnv('WEB_INTERNAL_URL', '');
        vi.stubEnv('TELEGRAM_BOT_TOKEN', '');
        const controller = new AbortController();
        vi.spyOn(telegram, 'getTelegramClient').mockResolvedValue(client);
        const materialize = vi.spyOn(metrics, 'materializeDailyMetrics').mockResolvedValue(undefined);
        db.activeChannels.mockResolvedValue(completed ? [{ ...channel, id: 2 }, channel] : [channel]);
        db.syncJobUpdate.mockResolvedValue({ count: 1 });
        db.transaction.mockImplementationOnce(async (callback: (tx: object) => Promise<unknown>) => callback({
          $queryRaw: async () => [{ acquired: true }],
          syncJob: { updateMany: vi.fn(), findFirst: vi.fn(), create: async () => ({ id: 9 }) },
        }));
        if (completed) getMessages.mockResolvedValueOnce([]);
        getMessages.mockResolvedValueOnce(page(150, 50));
        const saved = new Set<bigint>();
        db.postFindUnique.mockImplementation(({ where }) => saved.has(where.channelId_messageId.messageId) ? {} : null);
        db.postUpsert.mockImplementation(({ create }) => {
          saved.add(create.messageId);
          return { id: Number(create.messageId) };
        });
        vi.spyOn(images, 'savePostImage').mockImplementation(async () => {
          if (saved.size === 7) controller.abort();
        });

        const [result] = await Promise.all([runCollectCycle(controller.signal), vi.runAllTimersAsync()]);

        expect(result).toMatchObject({ successCount: completed, errorCount: 0, totalPosts: 7 });
        expect(db.postUpsert).toHaveBeenCalledTimes(7);
        expect(prisma.channel.update).toHaveBeenCalledTimes(completed);
        expect(materialize).toHaveBeenCalledTimes(completed);
        expect(db.syncJobUpdate).toHaveBeenLastCalledWith(expect.objectContaining({
          data: expect.objectContaining({
            status, channelsSucceeded: completed, channelsFailed: 0, postsAdded: 7,
            errorSummary: 'Сбор прерван при остановке worker',
          }),
        }));

        getMessages.mockResolvedValueOnce(page(150, 50));
        expect((await collect()).postsAdded).toBe(43);
        expect(saved.size).toBe(50);
        expect(prisma.channel.update).toHaveBeenLastCalledWith(expect.objectContaining({
          where: { id: channel.id }, data: expect.objectContaining({ lastMessageId: 150n }),
        }));
      },
    );
  });

  const post = (publishedAt: Date) => ({
    channelId: 1, messageId: 12n, publishedAt, views: 100,
    reactions: null, comments: null, forwards: null, text: null,
    groupedId: null, subscribersAtPublish: null,
  });

  it('records views only in the first 72 hours and no more often than every 45 minutes', async () => {
    await upsertPostWithStatus(post(new Date(now.getTime() - 72 * 60 * 60 * 1000)));
    expect(db.postSnapshotCreate).toHaveBeenCalledOnce();
    expect(db.postSnapshotCreate).toHaveBeenCalledWith({ data: { postId: 7, views: 100, collectedAt: now } });

    db.postSnapshotCreate.mockClear();
    db.postSnapshotFindFirst.mockResolvedValue({ collectedAt: new Date(now.getTime() - 44 * 60 * 1000) });
    await upsertPostWithStatus(post(new Date(now.getTime() - 60 * 60 * 1000)));
    expect(db.postSnapshotCreate).not.toHaveBeenCalled();

    db.postSnapshotFindFirst.mockResolvedValue({ collectedAt: new Date(now.getTime() - 45 * 60 * 1000) });
    await upsertPostWithStatus(post(new Date(now.getTime() - 60 * 60 * 1000)));
    expect(db.postSnapshotCreate).toHaveBeenCalledOnce();

    db.postSnapshotFindFirst.mockClear();
    db.postSnapshotCreate.mockClear();
    await upsertPostWithStatus(post(new Date(now.getTime() - 72 * 60 * 60 * 1000 - 1)));
    expect(db.postSnapshotFindFirst).not.toHaveBeenCalled();
    expect(db.postSnapshotCreate).not.toHaveBeenCalled();
  });

  it('saves available reaction details and preserves them when a later update has none', async () => {
    const publishedAt = new Date(now.getTime() - 60 * 60 * 1000);
    await upsertPostWithStatus({ ...post(publishedAt), reactions: 3,
      reactionBreakdown: [{ emoji: '🔥', count: 3 }] });
    expect(db.postUpsert).toHaveBeenLastCalledWith(expect.objectContaining({
      update: expect.objectContaining({ reactions: 3, reactionBreakdown: [{ emoji: '🔥', count: 3 }] }),
      create: expect.objectContaining({ reactions: 3, reactionBreakdown: [{ emoji: '🔥', count: 3 }] }),
    }));

    await upsertPostWithStatus({ ...post(publishedAt), reactionBreakdown: null });
    expect(db.postUpsert).toHaveBeenLastCalledWith(expect.objectContaining({
      update: expect.objectContaining({ reactions: undefined, reactionBreakdown: undefined }),
    }));
  });

  it('records only positive changes after the first observed counters', async () => {
    const publishedAt = new Date(now.getTime() - 60 * 60 * 1000);
    await upsertPostWithStatus({ ...post(publishedAt), reactions: 3, forwards: 1 });
    expect(db.engagementUpsert).not.toHaveBeenCalled();

    db.postFindUnique.mockResolvedValue({ reactions: 3, forwards: 1 });
    await upsertPostWithStatus({ ...post(publishedAt), reactions: 7, forwards: 2 });
    expect(db.engagementUpsert).toHaveBeenCalledWith({
      where: { postId_hourStart: { postId: 7, hourStart: now } },
      create: { channelId: 1, postId: 7, hourStart: now, reactionsAdded: 4, forwardsAdded: 1 },
      update: { reactionsAdded: { increment: 4 }, forwardsAdded: { increment: 1 } },
    });

    db.engagementUpsert.mockClear();
    db.postFindUnique.mockResolvedValue({ reactions: 7, forwards: 2 });
    await upsertPostWithStatus({ ...post(publishedAt), reactions: 7, forwards: 2 });
    expect(db.engagementUpsert).not.toHaveBeenCalled();

    await upsertPostWithStatus({ ...post(publishedAt), reactions: null, forwards: 1 });
    expect(db.engagementUpsert).not.toHaveBeenCalled();
  });

  it('preserves the post when optional hourly engagement persistence fails', async () => {
    db.postFindUnique.mockResolvedValue({ reactions: 1, forwards: 0 });
    db.engagementUpsert.mockRejectedValueOnce(new Error('engagement unavailable'));
    const result = await upsertPostWithStatus({ ...post(now), reactions: 2, forwards: 0 });
    expect(result).toEqual({ post: { id: 7 }, created: false });
    expect(db.postUpsert).toHaveBeenCalledTimes(2);
  });

  it('distinguishes a new post from an update using the previous row', async () => {
    const input = { ...post(now), views: null };
    await expect(upsertPostWithStatus(input)).resolves.toEqual({ post: { id: 7 }, created: true });

    db.postFindUnique.mockResolvedValueOnce({ reactions: null, forwards: null });
    await expect(upsertPostWithStatus(input)).resolves.toEqual({ post: { id: 7 }, created: false });
    expect(db.postFindUnique).toHaveBeenCalledTimes(2);
  });

  it('persists the post without counting it when the previous row could not be read', async () => {
    db.postFindUnique.mockRejectedValueOnce(new Error('previous row unavailable'));

    await expect(upsertPostWithStatus({ ...post(now), views: null }))
      .resolves.toEqual({ post: { id: 7 }, created: false });
    expect(db.postUpsert).toHaveBeenCalledOnce();
    expect(db.engagementUpsert).not.toHaveBeenCalled();
  });

  it('cleans up hourly engagement older than seven days', async () => {
    db.engagementFindMany.mockResolvedValueOnce([{ id: 9 }]).mockResolvedValueOnce([]);
    db.engagementDeleteMany.mockResolvedValue({ count: 1 });
    expect(await cleanupOldPostEngagementHours(now)).toBe(1);
    expect(db.engagementFindMany).toHaveBeenCalledWith({
      where: { hourStart: { lt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } },
      select: { id: true }, orderBy: { id: 'asc' }, take: 1000,
    });
  });

  it('skips unchanged mentions regardless of order and nullable fields', async () => {
    db.mentionFindMany.mockResolvedValueOnce([
      { type: 'forward', targetTgId: 7n, targetMessageId: 42n, targetUsername: null, createdAt: new Date(now) },
      { type: 'mention', targetUsername: 'partner', targetTgId: null, targetMessageId: null, createdAt: now },
    ]);
    await saveMentions(10, 1, [
      { type: 'mention', targetUsername: 'partner' },
      { type: 'forward', targetTgId: 7n, targetMessageId: 42n },
    ], { publishedAt: now });
    await saveMentions(11, 1, []);
    expect(db.mentionDeleteMany).not.toHaveBeenCalled();
    expect(db.mentionCreateMany).not.toHaveBeenCalled();
  });

  it('repairs a reset timestamp even if the mention content has not changed', async () => {
    const publishedAt = new Date(now.getTime() - 45 * 86400_000);
    const mention = { type: 'mention', targetUsername: 'partner' };
    db.mentionFindMany.mockResolvedValueOnce([{ ...mention, createdAt: now }]);
    await saveMentions(10, 1, [mention], { publishedAt });
    expect(db.mentionDeleteMany).toHaveBeenCalledOnce();
    expect(db.mentionCreateMany).toHaveBeenCalledWith({
      data: [{ ...mention, sourcePostId: 10, sourceChannelId: 1, createdAt: publishedAt }],
    });
  });

  it('replaces a changed target message ID inside a transaction', async () => {
    db.mentionFindMany.mockResolvedValueOnce([{ type: 'forward', targetTgId: 7n, targetMessageId: 41n }]);
    const order: string[] = [];
    db.mentionDeleteMany.mockImplementationOnce(async () => {
      order.push('deleteMany');
      return { count: 1 };
    });
    db.mentionCreateMany.mockImplementationOnce(async () => {
      order.push('createMany');
      return { count: 1 };
    });

    await saveMentions(10, 1, [{ type: 'forward', targetTgId: 7n, targetMessageId: 42n }]);

    expect(db.transaction).toHaveBeenCalledOnce();
    expect(order).toEqual(['deleteMany', 'createMany']);
    expect(db.mentionDeleteMany).toHaveBeenCalledWith({ where: { sourcePostId: 10 } });
    expect(db.mentionCreateMany).toHaveBeenCalledWith({ data: [{
      sourcePostId: 10, sourceChannelId: 1, targetUsername: undefined,
      targetTgId: 7n, targetMessageId: 42n, type: 'forward', createdAt: now,
    }] });
  });

  it('clears stale mentions when saveMentions receives an empty list', async () => {
    db.mentionFindMany.mockResolvedValueOnce([{ type: 'mention', targetUsername: 'old_partner' }]);
    await saveMentions(10, 1, []);

    expect(db.transaction).toHaveBeenCalledOnce();
    expect(db.mentionDeleteMany).toHaveBeenCalledWith({ where: { sourcePostId: 10 } });
    expect(db.mentionCreateMany).not.toHaveBeenCalled();
  });

  it('rolls back mention deletion when createMany fails inside the transaction', async () => {
    interface StoredMentionRow {
      sourcePostId: number;
      sourceChannelId: number;
      targetUsername?: string | null;
      targetTgId?: bigint | null;
      targetMessageId?: bigint | null;
      type: string;
    }
    let committedRows: StoredMentionRow[] = [
      { sourcePostId: 10, sourceChannelId: 1, targetUsername: 'old_partner', type: 'mention' },
    ];

    db.transaction.mockImplementationOnce(async (callback: (tx: object) => Promise<unknown>) => {
      let stagedRows = [...committedRows];
      const result = await callback({
        mention: {
          findMany: vi.fn(async () => stagedRows),
          deleteMany: vi.fn(async ({ where }: { where: { sourcePostId: number } }) => {
            stagedRows = stagedRows.filter((row) => row.sourcePostId !== where.sourcePostId);
            return { count: 1 };
          }),
          createMany: vi.fn(async () => {
            throw new Error('DB insert failed');
          }),
        },
      });
      committedRows = stagedRows;
      return result;
    });

    await expect(
      saveMentions(10, 1, [{ type: 'mention', targetUsername: 'new_partner' }]),
    ).rejects.toThrow('DB insert failed');

    expect(committedRows).toEqual([
      { sourcePostId: 10, sourceChannelId: 1, targetUsername: 'old_partner', type: 'mention' },
    ]);
  });

  it('appends only missing mentions without deleting existing rows when preserveExisting is enabled', async () => {
    db.mentionFindMany.mockResolvedValueOnce([
      { type: 'mention', targetUsername: 'root_partner', targetTgId: null, targetMessageId: null },
    ]);

    await saveMentions(
      10,
      1,
      [
        { type: 'mention', targetUsername: 'root_partner' },
        { type: 'mention', targetUsername: 'child_partner', targetMessageId: 55n },
      ],
      { preserveExisting: true, publishedAt: new Date(0) },
    );

    expect(db.transaction).toHaveBeenCalledOnce();
    expect(db.mentionDeleteMany).not.toHaveBeenCalled();
    expect(db.mentionCreateMany).toHaveBeenCalledWith({
      data: [
        {
          sourcePostId: 10,
          sourceChannelId: 1,
          targetUsername: 'child_partner',
          targetTgId: undefined,
          targetMessageId: 55n,
          createdAt: new Date(0),
          type: 'mention',
        },
      ],
    });
  });

  it('updates one fraud signal for today and removes same-day duplicates', async () => {
    db.fraudFindFirst.mockResolvedValue({ id: 9 });
    await saveFraudSignal(1, 'uniform_err', { flag: true, value: 0.04, reason: 'Подозрительно' });

    expect(db.fraudUpdate).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { value: 0.04, reason: 'Подозрительно', detectedAt: now },
    });
    expect(db.fraudDeleteMany).toHaveBeenCalledWith({ where: expect.objectContaining({
      channelId: 1, signalType: 'uniform_err', id: { not: 9 },
      detectedAt: { gte: new Date('2026-10-17T00:00:00.000Z'), lt: new Date('2026-10-18T00:00:00.000Z') },
    }) });
    expect(db.fraudCreate).not.toHaveBeenCalled();
  });

  it('creates a signal once for a new day and clears its active window when the flag ends', async () => {
    await saveFraudSignal(1, 'growth_smoothness', { flag: true, value: 0.03, reason: 'Подозрительно' });
    expect(db.fraudCreate).toHaveBeenCalledOnce();
    expect(db.fraudCreate).toHaveBeenCalledWith({ data: {
      channelId: 1, signalType: 'growth_smoothness', value: 0.03, reason: 'Подозрительно', detectedAt: now,
    } });

    await saveFraudSignal(1, 'growth_smoothness', { flag: false, value: 0, reason: '' });
    expect(db.fraudDeleteMany).toHaveBeenCalledWith({ where: {
      channelId: 1, signalType: 'growth_smoothness',
      detectedAt: { gte: new Date('2026-09-17T12:00:00.000Z') },
    } });
    expect(db.transaction).toHaveBeenCalledOnce();
  });

  it('deletes old post snapshots in bounded batches', async () => {
    db.postSnapshotFindMany
      .mockResolvedValueOnce(Array.from({ length: 1000 }, (_, index) => ({ id: index + 1 })))
      .mockResolvedValueOnce([{ id: 1001 }]);
    db.postSnapshotDeleteMany
      .mockResolvedValueOnce({ count: 1000 })
      .mockResolvedValueOnce({ count: 1 });

    expect(await cleanupOldPostSnapshots(now)).toBe(1001);
    expect(db.postSnapshotFindMany).toHaveBeenCalledTimes(2);
    expect(db.postSnapshotFindMany).toHaveBeenCalledWith({
      where: { collectedAt: { lt: new Date('2026-09-17T12:00:00.000Z') } },
      select: { id: true }, orderBy: { id: 'asc' }, take: 1000,
    });
    expect(db.postSnapshotDeleteMany).toHaveBeenLastCalledWith({ where: {
      id: { in: [1001] }, collectedAt: { lt: new Date('2026-09-17T12:00:00.000Z') },
    } });
  });

  it('deletes old post images in bounded batches by post publishedAt', async () => {
    const cutoff = new Date('2026-07-19T12:00:00.000Z');
    db.postFindMany
      .mockResolvedValueOnce(Array.from({ length: 1000 }, (_, index) => ({ id: index + 1 })))
      .mockResolvedValueOnce([{ id: 1005 }]);
    db.postImageDeleteMany
      .mockResolvedValueOnce({ count: 1000 })
      .mockResolvedValueOnce({ count: 1 });

    expect(await cleanupOldPostImages(now)).toBe(1001);
    expect(db.postFindMany).toHaveBeenCalledTimes(2);
    expect(db.postFindMany).toHaveBeenCalledWith({
      where: { publishedAt: { lt: cutoff }, image: { isNot: null } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 1000,
    });
    expect(db.postImageDeleteMany).toHaveBeenLastCalledWith({ where: { postId: { in: [1005] } } });
  });

  it('deletes old snapshots in batches while preserving the latest snapshot of each channel', async () => {
    const cutoff = new Date('2026-07-19T12:00:00.000Z');
    interface SnapshotRow {
      id: number;
      channelId: number;
      collectedAt: Date;
    }
    const rows: SnapshotRow[] = [
      // Неактивный канал с единственным старым снимком: должен сохраниться
      { id: 1, channelId: 10, collectedAt: new Date('2026-07-01T00:00:00.000Z') },
      // Неактивный канал с двумя старыми снимками: сохраняется самый свежий (id: 3)
      { id: 2, channelId: 20, collectedAt: new Date('2026-06-01T00:00:00.000Z') },
      { id: 3, channelId: 20, collectedAt: new Date('2026-07-10T00:00:00.000Z') },
      // Активный канал со старым и свежим снимками: старый (id: 4) удаляется
      { id: 4, channelId: 30, collectedAt: new Date('2026-06-15T00:00:00.000Z') },
      { id: 5, channelId: 30, collectedAt: new Date('2026-10-15T00:00:00.000Z') },
    ];
    let currentRows = [...rows];
    db.snapshotFindMany.mockImplementation(async (args: {
      where?: {
        collectedAt?: { lt: Date };
        channelId?: { in: number[] };
        id?: { notIn: number[] };
      };
      distinct?: string[];
      orderBy?: Array<{ collectedAt?: 'desc' | 'asc'; id?: 'desc' | 'asc' }> | { channelId?: 'asc'; id?: 'asc' };
      take?: number;
    }) => {
      let result = [...currentRows];
      if (args.where?.channelId) {
        const allowed = new Set(args.where.channelId.in);
        result = result.filter(row => allowed.has(row.channelId));
      }
      if (args.where?.collectedAt) {
        result = result.filter(row => row.collectedAt < args.where!.collectedAt!.lt);
      }
      if (args.where?.id) {
        const excluded = new Set(args.where.id.notIn);
        result = result.filter(row => !excluded.has(row.id));
      }
      if (Array.isArray(args.orderBy)) {
        result.sort((a, b) => b.collectedAt.getTime() - a.collectedAt.getTime() || b.id - a.id);
      } else if (args.orderBy?.channelId === 'asc') {
        result.sort((a, b) => a.channelId - b.channelId);
      } else {
        result.sort((a, b) => a.id - b.id);
      }
      if (args.distinct?.includes('channelId')) {
        const seen = new Set<number>();
        result = result.filter(row => {
          if (seen.has(row.channelId)) return false;
          seen.add(row.channelId);
          return true;
        });
      }
      return args.take ? result.slice(0, args.take) : result;
    });
    db.snapshotDeleteMany.mockImplementation(async (args: { where: { id: { in: number[] }; collectedAt: { lt: Date } } }) => {
      const toDelete = new Set(args.where.id.in);
      const before = currentRows.length;
      currentRows = currentRows.filter(row => !(toDelete.has(row.id) && row.collectedAt < args.where.collectedAt.lt));
      return { count: before - currentRows.length };
    });

    expect(await cleanupOldSnapshots(now)).toBe(2);
    expect(currentRows.map(row => row.id).sort((a, b) => a - b)).toEqual([1, 3, 5]);
    expect(db.snapshotDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: [2, 4] }, collectedAt: { lt: cutoff } },
    });
  });

  it('deletes old fraud signals and finished sync jobs in bounded batches', async () => {
    const cutoff = new Date('2026-07-19T12:00:00.000Z');
    db.fraudFindMany.mockResolvedValueOnce([{ id: 7 }, { id: 8 }]);
    db.fraudDeleteMany.mockResolvedValueOnce({ count: 2 });
    db.syncJobFindMany.mockResolvedValueOnce([{ id: 15 }]);
    db.syncJobDeleteMany.mockResolvedValueOnce({ count: 1 });

    expect(await cleanupOldFraudSignals(now)).toBe(2);
    expect(db.fraudFindMany).toHaveBeenCalledWith({
      where: { detectedAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 1000,
    });
    expect(db.fraudDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: [7, 8] }, detectedAt: { lt: cutoff } },
    });

    expect(await cleanupOldSyncJobs(now)).toBe(1);
    expect(db.syncJobFindMany).toHaveBeenCalledWith({
      where: { status: { not: 'RUNNING' }, startedAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 1000,
    });
    expect(db.syncJobDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: [15] }, status: { not: 'RUNNING' }, startedAt: { lt: cutoff } },
    });

    expect(await cleanupOldPostImages(now, 0)).toBe(0);
    expect(await cleanupOldSnapshots(now, -5)).toBe(0);
  });

  it('orders album root lookup ascending and ignores blank text or undefined metadata on updates', async () => {
    await getExistingGroupPost(1, 99n);
    expect(db.postFindFirst).toHaveBeenCalledWith({
      where: { channelId: 1, groupedId: 99n },
      orderBy: { messageId: 'asc' },
    });

    await upsertPostWithStatus({
      ...post(now),
      text: '   ',
      reactions: null,
      forwards: null,
      isAd: undefined,
      contentType: undefined,
    });
    expect(db.postUpsert).toHaveBeenLastCalledWith(expect.objectContaining({
      update: expect.objectContaining({
        text: undefined,
        reactions: undefined,
        forwards: undefined,
        isAd: undefined,
        contentType: undefined,
      }),
    }));
  });
});
