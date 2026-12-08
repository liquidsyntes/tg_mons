import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { TotalList } from 'telegram/Helpers';
import bigInt from 'big-integer';
import { TelegramTimeoutError, runCollectCycle } from '../collector';
import { disconnectTelegramClient, getTelegramClient } from '../client';
import { prisma } from '@/lib/prisma';

const dbMocks = vi.hoisted(() => ({
  channelFindMany: vi.fn(),
  channelFindUnique: vi.fn().mockResolvedValue({ id: 1, title: 'Channel', isActive: true, username: 'test' }),
  channelUpdate: vi.fn().mockResolvedValue({}),
  syncJobUpdateMany: vi.fn().mockResolvedValue({ count: 1 }),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: vi.fn(async (callback: (tx: object) => Promise<unknown>) => {
      const syncJob = {
        create: vi.fn().mockResolvedValue({ id: 1 }),
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      };
      return callback({ $queryRaw: vi.fn().mockResolvedValue([{ acquired: true }]), syncJob });
    }),
    channel: {
      findMany: dbMocks.channelFindMany,
      findUnique: dbMocks.channelFindUnique,
      update: dbMocks.channelUpdate,
    },
    snapshot: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
    },
    channelMetricDaily: {
      upsert: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    post: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    postSnapshot: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    postEngagementHour: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    fraudSignal: {
      create: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    syncJob: {
      create: vi.fn().mockResolvedValue({ id: 1 }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: dbMocks.syncJobUpdateMany,
    }
  },
}));

vi.mock('../client', () => ({
  getTelegramClient: vi.fn(),
  disconnectTelegramClient: vi.fn().mockResolvedValue(undefined),
}));

describe('runCollectCycle Reconnection', () => {
  let mockClient1: any;
  let mockClient2: any;

  beforeEach(() => {
    vi.clearAllMocks();

    mockClient1 = {
      disconnect: vi.fn().mockResolvedValue(undefined),
      invoke: vi.fn().mockResolvedValue({ fullChat: { participantsCount: 100 } }),
      getEntity: vi.fn().mockResolvedValue({ id: 1, className: 'Channel', title: 'Test' }),
      getMessages: vi.fn().mockRejectedValue(new TelegramTimeoutError('getMessages', 'test')),
    };

    mockClient2 = {
      disconnect: vi.fn(),
      invoke: vi.fn().mockResolvedValue({ fullChat: { participantsCount: 200 } }),
      getEntity: vi.fn().mockResolvedValue({ id: 2, className: 'Channel', title: 'Test 2' }),
      getMessages: vi.fn().mockResolvedValue([]),
    };
  });

  it('reconnects client on TelegramTimeoutError and continues processing', async () => {
    (prisma.channel.findMany as any).mockResolvedValue([
      { id: 1, title: 'Channel 1', isActive: true, username: 'test1' },
      { id: 2, title: 'Channel 2', isActive: true, username: 'test2' },
    ]);
    (prisma.channel.findUnique as any)
      .mockResolvedValueOnce({ id: 1, title: 'Channel 1', isActive: true, username: 'test1' })
      .mockResolvedValueOnce({ id: 2, title: 'Channel 2', isActive: true, username: 'test2' });

    (getTelegramClient as any)
      .mockResolvedValueOnce(mockClient1)
      .mockResolvedValueOnce(mockClient2);

    const result = await runCollectCycle();

    expect(getTelegramClient).toHaveBeenCalledTimes(2); 
    expect(mockClient1.disconnect).toHaveBeenCalledTimes(1);
    expect(mockClient2.getMessages).toHaveBeenCalledTimes(1);
    expect(result.errorCount).toBe(1);
    expect(result.successCount).toBe(1);
    expect(result.totalChannels).toBe(2);
    expect(prisma.fraudSignal.deleteMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ channelId: 2, signalType: 'uniform_err' }),
    }));
    expect(prisma.postSnapshot.findMany).toHaveBeenCalledOnce();
  }, 15000);

  it('finishes the current channel then marks the interrupted cycle partial', async () => {
    const controller = new AbortController();
    const channel = (id: number) => ({
      id, title: `Channel ${id}`, username: `test${id}`, tgId: null, type: 'channel', niche: 'general',
      isMine: false, isFavorite: false, isActive: true, consecutiveErrors: 0, lastMessageId: null,
      lastError: null, lastCollectedAt: null, createdAt: new Date(),
    });
    vi.mocked(prisma.channel.findMany).mockResolvedValue([channel(1), channel(2)]);
    mockClient1.getMessages.mockImplementation(async () => {
      controller.abort();
      return [];
    });
    vi.mocked(getTelegramClient).mockResolvedValue(mockClient1);

    const result = await runCollectCycle(controller.signal);

    expect(result.successCount).toBe(1);
    expect(mockClient1.getEntity).toHaveBeenCalledTimes(1);
    expect(prisma.syncJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'PARTIAL', channelsSucceeded: 1 }),
    }));
  });
});

interface StatefulChannel {
  id: number;
  title: string;
  username: string | null;
  tgId: bigint | null;
  type: string;
  niche: string;
  isMine: boolean;
  isFavorite: boolean;
  isActive: boolean;
  consecutiveErrors: number;
  lastMessageId: bigint | null;
  lastError: string | null;
  lastCollectedAt: Date | null;
  createdAt: Date;
}

function makeChannel(id: number): StatefulChannel {
  return {
    id,
    title: `Channel ${id}`,
    username: `test${id}`,
    tgId: null,
    type: 'channel',
    niche: 'general',
    isMine: false,
    isFavorite: false,
    isActive: true,
    consecutiveErrors: 0,
    lastMessageId: null,
    lastError: null,
    lastCollectedAt: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  };
}

function makeChatFull(participantsCount: number): Api.messages.ChatFull {
  return new Api.messages.ChatFull({
    fullChat: new Api.ChannelFull({
      id: bigInt(1),
      about: '',
      participantsCount,
      readInboxMaxId: 0,
      readOutboxMaxId: 0,
      unreadCount: 0,
      chatPhoto: new Api.PhotoEmpty({ id: bigInt(0) }),
      notifySettings: new Api.PeerNotifySettings({}),
      botInfo: [],
      pts: 0,
    }),
    chats: [],
    users: [],
  });
}

function createStubClient(overrides: {
  getEntity: (entity: unknown) => Promise<Api.PeerChannel>;
  invoke: () => Promise<Api.messages.ChatFull>;
  getMessages: (entity: unknown, options: unknown) => Promise<TotalList<Api.Message>>;
}): TelegramClient {
  const client = new TelegramClient(new StringSession(''), 1, 'test', {});
  vi.spyOn(client, 'disconnect').mockResolvedValue(undefined);
  Object.assign(client, overrides);
  return client;
}

describe('runCollectCycle initial backfill and session auth error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '');
    vi.stubEnv('WEB_INTERNAL_URL', '');
    vi.stubEnv('COLLECT_API_TOKEN', '');
    dbMocks.syncJobUpdateMany.mockResolvedValue({ count: 1 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function runCycleWithFakeTimers() {
    const promise = runCollectCycle();
    await vi.runAllTimersAsync();
    return promise;
  }

  it('preserves lastCollectedAt = null on fetchChannelMessages failure so the next run keeps 30-day backfill (limit: 1000)', async () => {
    const channel = makeChannel(1);
    const entity = new Api.PeerChannel({ channelId: bigInt(1) });
    const getMessagesMock = vi.fn()
      .mockRejectedValueOnce(new Error('RPCError: CHANNEL_PRIVATE'))
      .mockResolvedValueOnce(new TotalList<Api.Message>());
    const client = createStubClient({
      getEntity: vi.fn().mockResolvedValue(entity),
      invoke: vi.fn().mockResolvedValue(makeChatFull(100)),
      getMessages: getMessagesMock,
    });

    vi.mocked(getTelegramClient).mockResolvedValue(client);
    dbMocks.channelFindMany.mockImplementation(async () => [channel]);
    dbMocks.channelFindUnique.mockImplementation(async () => channel);
    dbMocks.channelUpdate.mockImplementation(async (args: {
      data: {
        lastMessageId?: bigint | null;
        lastCollectedAt?: Date | null;
        lastError?: string | null;
        consecutiveErrors?: number;
      };
    }) => {
      if (args.data.lastMessageId !== undefined) channel.lastMessageId = args.data.lastMessageId;
      if (args.data.lastCollectedAt !== undefined) channel.lastCollectedAt = args.data.lastCollectedAt;
      if (args.data.lastError !== undefined) channel.lastError = args.data.lastError;
      if (args.data.consecutiveErrors !== undefined) channel.consecutiveErrors = args.data.consecutiveErrors;
      return channel;
    });

    const firstResult = await runCycleWithFakeTimers();

    expect(firstResult.errorCount).toBe(1);
    expect(firstResult.successCount).toBe(0);
    expect(getMessagesMock).toHaveBeenNthCalledWith(1, entity, { limit: 1000 });
    expect(channel.lastCollectedAt).toBeNull();
    expect(channel.consecutiveErrors).toBe(1);
    expect(channel.lastError).toBe('RPCError: CHANNEL_PRIVATE');

    const secondResult = await runCycleWithFakeTimers();

    expect(secondResult.errorCount).toBe(0);
    expect(secondResult.successCount).toBe(1);
    expect(getMessagesMock).toHaveBeenNthCalledWith(2, entity, { limit: 1000 });
    expect(channel.lastCollectedAt).toBeInstanceOf(Date);
    expect(channel.consecutiveErrors).toBe(0);
    expect(channel.lastError).toBeNull();
  });

  it.each(['AUTH_KEY_DUPLICATED', 'SESSION_REVOKED'])(
    'aborts runCollectCycle with fatalError on %s from fetchChannelMessages without penalizing channels',
    async (errorCode) => {
      const channel1 = makeChannel(1);
      const channel2 = makeChannel(2);
      const entity = new Api.PeerChannel({ channelId: bigInt(1) });
      const authError = Object.assign(new Error('RPC error'), { errorMessage: errorCode });
      const getEntityMock = vi.fn().mockResolvedValue(entity);
      const client = createStubClient({
        getEntity: getEntityMock,
        invoke: vi.fn().mockResolvedValue(makeChatFull(100)),
        getMessages: vi.fn().mockRejectedValueOnce(authError),
      });

      vi.mocked(getTelegramClient).mockResolvedValue(client);
      dbMocks.channelFindMany.mockResolvedValue([channel1, channel2]);

      const result = await runCycleWithFakeTimers();

      expect(result).toEqual(expect.objectContaining({
        totalChannels: 2,
        successCount: 0,
        errorCount: 0,
      }));
      expect(getEntityMock).toHaveBeenCalledTimes(1);
      expect(disconnectTelegramClient).toHaveBeenCalledTimes(1);
      expect(dbMocks.channelUpdate).not.toHaveBeenCalled();
      expect(dbMocks.syncJobUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          errorSummary: expect.stringContaining('Telegram session authorization failed: RPC error'),
        }),
      }));
    },
  );
});
