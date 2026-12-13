import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

const db = vi.hoisted(() => ({
  postUpsert: vi.fn(),
  postFindFirst: vi.fn(),
  postFindUnique: vi.fn(),
  engagementUpsert: vi.fn(),
  engagementFindMany: vi.fn(),
  engagementDeleteMany: vi.fn(),
  postSnapshotFindFirst: vi.fn(),
  postSnapshotCreate: vi.fn(),
  postSnapshotFindMany: vi.fn(),
  postSnapshotDeleteMany: vi.fn(),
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
    findFirst: db.fraudFindFirst,
    update: db.fraudUpdate,
    create: db.fraudCreate,
    deleteMany: db.fraudDeleteMany,
  };
  return { prisma: {
    channel: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    snapshot: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    post: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn(), upsert: db.postUpsert,
      findFirst: db.postFindFirst, findUnique: db.postFindUnique },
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

vi.mock('telegram', () => ({
  Api: {
    channels: { GetFullChannel: vi.fn() },
    messages: { CheckChatInvite: vi.fn() },
  },
  TelegramClient: vi.fn(),
}));

vi.mock('telegram/sessions/index.js', () => ({
  StringSession: vi.fn(),
}));

import { withRateLimitAndRetry, sleep } from '@/worker/fetcher';
import { cleanupOldPostEngagementHours, cleanupOldPostSnapshots, getExistingGroupPost, saveFraudSignal, saveMentions, upsertPostWithReactions, upsertPostWithStatus } from '@/worker/persister';

describe('withRateLimitAndRetry', () => {
  it('returns result on first success', async () => {
    const fn = vi.fn().mockResolvedValue('success');
    const result = await withRateLimitAndRetry(fn, 3);
    expect(result).toBe('success');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries on FLOOD_WAIT error', async () => {
    const floodError: any = new Error('FLOOD_WAIT_2');
    floodError.errorMessage = 'FLOOD_WAIT_2';
    floodError.seconds = 0; // minimal wait to avoid timeout

    const fn = vi.fn()
      .mockRejectedValueOnce(floodError)
      .mockResolvedValueOnce('success-after-retry');

    const result = await withRateLimitAndRetry(fn, 3);
    expect(result).toBe('success-after-retry');
    expect(fn).toHaveBeenCalledTimes(2);
  }, 10000);

  it('throws after max retries exceeded', async () => {
    const floodError: any = new Error('FLOOD_WAIT_1');
    floodError.errorMessage = 'FLOOD_WAIT_1';
    floodError.seconds = 0;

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
    db.postUpsert.mockResolvedValue({ id: 7 });
    db.postFindFirst.mockResolvedValue(null);
    db.postFindUnique.mockResolvedValue(null);
    db.engagementFindMany.mockResolvedValue([]);
    db.engagementDeleteMany.mockResolvedValue({ count: 0 });
    db.postSnapshotFindFirst.mockResolvedValue(null);
    db.postSnapshotFindMany.mockResolvedValue([]);
    db.postSnapshotDeleteMany.mockResolvedValue({ count: 0 });
    db.fraudFindFirst.mockResolvedValue(null);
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

  const post = (publishedAt: Date) => ({
    channelId: 1, messageId: 12n, publishedAt, views: 100,
    reactions: null, comments: null, forwards: null, text: null,
    groupedId: null, subscribersAtPublish: null,
  });

  it('records views only in the first 72 hours and no more often than every 45 minutes', async () => {
    await upsertPostWithReactions(post(new Date(now.getTime() - 72 * 60 * 60 * 1000)));
    expect(db.postSnapshotCreate).toHaveBeenCalledOnce();
    expect(db.postSnapshotCreate).toHaveBeenCalledWith({ data: { postId: 7, views: 100, collectedAt: now } });

    db.postSnapshotCreate.mockClear();
    db.postSnapshotFindFirst.mockResolvedValue({ collectedAt: new Date(now.getTime() - 44 * 60 * 1000) });
    await upsertPostWithReactions(post(new Date(now.getTime() - 60 * 60 * 1000)));
    expect(db.postSnapshotCreate).not.toHaveBeenCalled();

    db.postSnapshotFindFirst.mockResolvedValue({ collectedAt: new Date(now.getTime() - 45 * 60 * 1000) });
    await upsertPostWithReactions(post(new Date(now.getTime() - 60 * 60 * 1000)));
    expect(db.postSnapshotCreate).toHaveBeenCalledOnce();

    db.postSnapshotFindFirst.mockClear();
    db.postSnapshotCreate.mockClear();
    await upsertPostWithReactions(post(new Date(now.getTime() - 72 * 60 * 60 * 1000 - 1)));
    expect(db.postSnapshotFindFirst).not.toHaveBeenCalled();
    expect(db.postSnapshotCreate).not.toHaveBeenCalled();
  });

  it('saves available reaction details and preserves them when a later update has none', async () => {
    const publishedAt = new Date(now.getTime() - 60 * 60 * 1000);
    await upsertPostWithReactions({ ...post(publishedAt), reactions: 3,
      reactionBreakdown: [{ emoji: '🔥', count: 3 }] });
    expect(db.postUpsert).toHaveBeenLastCalledWith(expect.objectContaining({
      update: expect.objectContaining({ reactions: 3, reactionBreakdown: [{ emoji: '🔥', count: 3 }] }),
      create: expect.objectContaining({ reactions: 3, reactionBreakdown: [{ emoji: '🔥', count: 3 }] }),
    }));

    await upsertPostWithReactions({ ...post(publishedAt), reactionBreakdown: null });
    expect(db.postUpsert).toHaveBeenLastCalledWith(expect.objectContaining({
      update: expect.objectContaining({ reactions: undefined, reactionBreakdown: undefined }),
    }));
  });

  it('records only positive changes after the first observed counters', async () => {
    const publishedAt = new Date(now.getTime() - 60 * 60 * 1000);
    await upsertPostWithReactions({ ...post(publishedAt), reactions: 3, forwards: 1 });
    expect(db.engagementUpsert).not.toHaveBeenCalled();

    db.postFindUnique.mockResolvedValue({ reactions: 3, forwards: 1 });
    await upsertPostWithReactions({ ...post(publishedAt), reactions: 7, forwards: 2 });
    expect(db.engagementUpsert).toHaveBeenCalledWith({
      where: { postId_hourStart: { postId: 7, hourStart: now } },
      create: { channelId: 1, postId: 7, hourStart: now, reactionsAdded: 4, forwardsAdded: 1 },
      update: { reactionsAdded: { increment: 4 }, forwardsAdded: { increment: 1 } },
    });

    db.engagementUpsert.mockClear();
    db.postFindUnique.mockResolvedValue({ reactions: 7, forwards: 2 });
    await upsertPostWithReactions({ ...post(publishedAt), reactions: 7, forwards: 2 });
    expect(db.engagementUpsert).not.toHaveBeenCalled();

    await upsertPostWithReactions({ ...post(publishedAt), reactions: null, forwards: 1 });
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

  it('persists the target message ID with a mention inside a transaction', async () => {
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
      targetTgId: 7n, targetMessageId: 42n, type: 'forward',
    }] });
  });

  it('clears stale mentions when saveMentions receives an empty list', async () => {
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
      { preserveExisting: true },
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

  it('orders album root lookup ascending and ignores blank text or undefined metadata on updates', async () => {
    await getExistingGroupPost(1, 99n);
    expect(db.postFindFirst).toHaveBeenCalledWith({
      where: { channelId: 1, groupedId: 99n },
      orderBy: { messageId: 'asc' },
    });

    await upsertPostWithReactions({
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
