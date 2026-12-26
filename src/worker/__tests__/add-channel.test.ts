import type { Channel } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  addChannelByInput: vi.fn(),
  collectChannelData: vi.fn(),
  getTelegramClient: vi.fn(),
  materializeDailyMetrics: vi.fn(),
  evaluateAndSaveChannelFraudSignals: vi.fn(),
  channelUpdate: vi.fn(),
  loggerInfo: vi.fn(),
  loggerWarn: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('../collector', () => ({
  addChannelByInput: mocks.addChannelByInput,
  collectChannelData: mocks.collectChannelData,
}));
vi.mock('../client', () => ({
  getTelegramClient: mocks.getTelegramClient,
}));
vi.mock('@/lib/materialize', () => ({
  materializeDailyMetrics: mocks.materializeDailyMetrics,
}));
vi.mock('../fraud-evaluator', () => ({
  evaluateAndSaveChannelFraudSignals: mocks.evaluateAndSaveChannelFraudSignals,
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    channel: {
      update: mocks.channelUpdate,
    },
  },
}));
vi.mock('@/lib/logger', () => ({
  logger: {
    info: mocks.loggerInfo,
    warn: mocks.loggerWarn,
    error: mocks.loggerError,
  },
}));

import { addChannelWithInitialBackfill } from '../add-channel';
import { TaskCoordinator } from '../task-coordinator';

function makeChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: 42,
    tgId: 123456789n,
    username: 'test_channel',
    title: 'Test Channel',
    type: 'channel',
    isMine: false,
    isFavorite: false,
    isActive: true,
    niche: 'general',
    lastMessageId: null,
    lastCollectedAt: null,
    lastError: null,
    consecutiveErrors: 0,
    createdAt: new Date('2026-12-26T00:00:00.000Z'),
    ...overrides,
  };
}

describe('addChannelWithInitialBackfill', () => {
  const originalToken = process.env.COLLECT_API_TOKEN;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.COLLECT_API_TOKEN = 'secret-collect-token';
    mocks.getTelegramClient.mockResolvedValue({});
    mocks.collectChannelData.mockResolvedValue({
      snapshotsAdded: 1,
      postsAdded: 10,
      durationMs: 25,
      interrupted: false,
    });
    mocks.materializeDailyMetrics.mockResolvedValue(undefined);
    mocks.evaluateAndSaveChannelFraudSignals.mockResolvedValue(undefined);
    mocks.channelUpdate.mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (originalToken === undefined) delete process.env.COLLECT_API_TOKEN;
    else process.env.COLLECT_API_TOKEN = originalToken;
  });

  it('materializes 30 days of metrics and then evaluates fraud signals after successful backfill', async () => {
    const coordinator = new TaskCoordinator();
    const channel = makeChannel();
    const callOrder: string[] = [];
    mocks.addChannelByInput.mockResolvedValueOnce(channel);
    mocks.materializeDailyMetrics.mockImplementationOnce(async () => {
      callOrder.push('materialize');
    });
    mocks.evaluateAndSaveChannelFraudSignals.mockImplementationOnce(async () => {
      callOrder.push('fraud');
    });

    const result = await addChannelWithInitialBackfill(coordinator, '@test_channel', true);

    expect(result).toBe(channel);
    expect(mocks.addChannelByInput).toHaveBeenCalledExactlyOnceWith('@test_channel', true);
    expect(mocks.collectChannelData).toHaveBeenCalledExactlyOnceWith({}, channel, true, expect.any(AbortSignal));
    expect(mocks.materializeDailyMetrics).toHaveBeenCalledExactlyOnceWith(channel.id, 30);
    expect(mocks.evaluateAndSaveChannelFraudSignals).toHaveBeenCalledExactlyOnceWith(channel);
    expect(callOrder).toEqual(['materialize', 'fraud']);
    expect(mocks.channelUpdate).not.toHaveBeenCalled();
  });

  it('returns channel without writing lastError and continues fraud evaluation when materialization throws', async () => {
    const coordinator = new TaskCoordinator();
    const channel = makeChannel();
    mocks.addChannelByInput.mockResolvedValueOnce(channel);
    mocks.materializeDailyMetrics.mockRejectedValueOnce(new Error('DB failure with secret-collect-token'));

    const result = await addChannelWithInitialBackfill(coordinator, '@test_channel');

    expect(result).toBe(channel);
    expect(mocks.loggerError).toHaveBeenCalledExactlyOnceWith(
      'Initial channel materialization failed',
      { channelId: channel.id, title: channel.title },
      'DB failure with [скрыто]',
    );
    expect(mocks.evaluateAndSaveChannelFraudSignals).toHaveBeenCalledExactlyOnceWith(channel);
    expect(mocks.channelUpdate).not.toHaveBeenCalled();
  });

  it('returns channel without writing lastError when fraud evaluation throws', async () => {
    const coordinator = new TaskCoordinator();
    const channel = makeChannel();
    mocks.addChannelByInput.mockResolvedValueOnce(channel);
    mocks.evaluateAndSaveChannelFraudSignals.mockRejectedValueOnce(new Error('Fraud error secret-collect-token'));

    const result = await addChannelWithInitialBackfill(coordinator, '@test_channel');

    expect(result).toBe(channel);
    expect(mocks.materializeDailyMetrics).toHaveBeenCalledExactlyOnceWith(channel.id, 30);
    expect(mocks.loggerError).toHaveBeenCalledExactlyOnceWith(
      'Initial channel fraud evaluation failed',
      { channelId: channel.id, title: channel.title },
      'Fraud error [скрыто]',
    );
    expect(mocks.channelUpdate).not.toHaveBeenCalled();
  });

  it('skips materialization and fraud evaluation when signal is aborted during backfill', async () => {
    const coordinator = new TaskCoordinator();
    const channel = makeChannel();
    mocks.addChannelByInput.mockResolvedValueOnce(channel);
    mocks.collectChannelData.mockImplementationOnce(async () => {
      coordinator.requestShutdown();
      return { snapshotsAdded: 1, postsAdded: 5, durationMs: 12, interrupted: false };
    });

    const result = await addChannelWithInitialBackfill(coordinator, '@test_channel');

    expect(result).toBe(channel);
    expect(mocks.materializeDailyMetrics).not.toHaveBeenCalled();
    expect(mocks.evaluateAndSaveChannelFraudSignals).not.toHaveBeenCalled();
    expect(mocks.channelUpdate).not.toHaveBeenCalled();
  });

  it('skips materialization and fraud evaluation when backfill returns interrupted: true', async () => {
    const coordinator = new TaskCoordinator();
    const channel = makeChannel();
    mocks.addChannelByInput.mockResolvedValueOnce(channel);
    mocks.collectChannelData.mockResolvedValueOnce({
      snapshotsAdded: 1,
      postsAdded: 3,
      durationMs: 10,
      interrupted: true,
    });

    const result = await addChannelWithInitialBackfill(coordinator, '@test_channel');

    expect(result).toBe(channel);
    expect(mocks.materializeDailyMetrics).not.toHaveBeenCalled();
    expect(mocks.evaluateAndSaveChannelFraudSignals).not.toHaveBeenCalled();
    expect(mocks.channelUpdate).not.toHaveBeenCalled();
  });

  it('skips fraud evaluation when signal is aborted during materialization', async () => {
    const coordinator = new TaskCoordinator();
    const channel = makeChannel();
    mocks.addChannelByInput.mockResolvedValueOnce(channel);
    mocks.materializeDailyMetrics.mockImplementationOnce(async () => {
      coordinator.requestShutdown();
    });

    const result = await addChannelWithInitialBackfill(coordinator, '@test_channel');

    expect(result).toBe(channel);
    expect(mocks.materializeDailyMetrics).toHaveBeenCalledExactlyOnceWith(channel.id, 30);
    expect(mocks.evaluateAndSaveChannelFraudSignals).not.toHaveBeenCalled();
    expect(mocks.channelUpdate).not.toHaveBeenCalled();
  });

  it('records lastError and skips post-processing when collectChannelData fails', async () => {
    const coordinator = new TaskCoordinator();
    const channel = makeChannel();
    mocks.addChannelByInput.mockResolvedValueOnce(channel);
    mocks.collectChannelData.mockRejectedValueOnce(new Error('Network timeout secret-collect-token'));

    const result = await addChannelWithInitialBackfill(coordinator, '@test_channel');

    expect(result).toBe(channel);
    expect(mocks.loggerWarn).toHaveBeenCalledExactlyOnceWith('Initial channel backfill failed', { channelId: channel.id });
    expect(mocks.channelUpdate).toHaveBeenCalledExactlyOnceWith({
      where: { id: channel.id },
      data: { lastError: 'Network timeout [скрыто]' },
    });
    expect(mocks.materializeDailyMetrics).not.toHaveBeenCalled();
    expect(mocks.evaluateAndSaveChannelFraudSignals).not.toHaveBeenCalled();
  });
});
