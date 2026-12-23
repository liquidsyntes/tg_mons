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

describe('runCollectCycle reconnection, backfill and session errors', () => {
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

  async function runCycleWithFakeTimers(signal?: AbortSignal) {
    const promise = runCollectCycle(signal);
    await vi.runAllTimersAsync();
    return promise;
  }

  it('resets the shared client after a timeout before processing the next channel', async () => {
    const channels = [makeChannel(1), makeChannel(2)];
    dbMocks.channelFindMany.mockResolvedValue(channels);
    dbMocks.channelFindUnique.mockResolvedValueOnce(channels[0]).mockResolvedValueOnce(channels[1]);
    const first = createStubClient({
      getEntity: vi.fn().mockResolvedValue(new Api.PeerChannel({ channelId: bigInt(1) })),
      invoke: vi.fn().mockResolvedValue(makeChatFull(100)),
      getMessages: vi.fn().mockRejectedValue(new TelegramTimeoutError('getMessages', 'test')),
    });
    const second = createStubClient({
      getEntity: vi.fn().mockResolvedValue(new Api.PeerChannel({ channelId: bigInt(2) })),
      invoke: vi.fn().mockResolvedValue(makeChatFull(200)),
      getMessages: vi.fn().mockResolvedValue(new TotalList<Api.Message>()),
    });
    vi.mocked(getTelegramClient).mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    const result = await runCycleWithFakeTimers();

    expect(getTelegramClient).toHaveBeenCalledTimes(2);
    expect(disconnectTelegramClient).toHaveBeenCalledOnce();
    expect(vi.mocked(disconnectTelegramClient).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(getTelegramClient).mock.invocationCallOrder[1]);
    expect(first.disconnect).not.toHaveBeenCalled();
    expect(second.getMessages).toHaveBeenCalledOnce();
    expect(result.errorCount).toBe(1);
    expect(result.successCount).toBe(1);
    expect(result.totalChannels).toBe(2);
    expect(prisma.fraudSignal.deleteMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ channelId: 2, signalType: 'uniform_err' }),
    }));
    expect(prisma.postSnapshot.findMany).toHaveBeenCalledOnce();
  });

  it('finishes the current channel then marks the interrupted cycle partial', async () => {
    const controller = new AbortController();
    dbMocks.channelFindMany.mockResolvedValue([makeChannel(1), makeChannel(2)]);
    const client = createStubClient({
      getEntity: vi.fn().mockResolvedValue(new Api.PeerChannel({ channelId: bigInt(1) })),
      invoke: vi.fn().mockResolvedValue(makeChatFull(100)),
      getMessages: async () => {
        controller.abort();
        return new TotalList<Api.Message>();
      },
    });
    vi.mocked(getTelegramClient).mockResolvedValue(client);

    const result = await runCycleWithFakeTimers(controller.signal);

    expect(result.successCount).toBe(1);
    expect(client.getEntity).toHaveBeenCalledTimes(1);
    expect(prisma.syncJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'PARTIAL', channelsSucceeded: 1 }),
    }));
  });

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
