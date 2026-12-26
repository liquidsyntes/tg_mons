import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';

const mocks = vi.hoisted(() => ({
  collect: vi.fn(),
  add: vi.fn(),
  backfill: vi.fn(),
  client: vi.fn(),
  materialize: vi.fn(),
  evaluateFraud: vi.fn(),
}));
vi.mock('../collector', () => ({ runCollectCycle: mocks.collect, addChannelByInput: mocks.add, collectChannelData: mocks.backfill }));
vi.mock('../client', () => ({ getTelegramClient: mocks.client }));
vi.mock('@/lib/materialize', () => ({ materializeDailyMetrics: mocks.materialize }));
vi.mock('../fraud-evaluator', () => ({ evaluateAndSaveChannelFraudSignals: mocks.evaluateFraud }));
vi.mock('@/lib/prisma', () => ({ prisma: { channel: { update: vi.fn() } } }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { logger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import { addChannelWithInitialBackfill } from '../add-channel';
import { createWorkerServer } from '../server';
import { TaskCoordinator } from '../task-coordinator';

function deferred() {
  let resolve!: (value: object) => void;
  const promise = new Promise<object>(done => { resolve = done; });
  return { promise, resolve };
}

describe('worker internal API', () => {
  const originalToken = process.env.COLLECT_API_TOKEN;
  beforeEach(() => { vi.clearAllMocks(); process.env.COLLECT_API_TOKEN = 'test-token'; });
  afterEach(() => {
    if (originalToken === undefined) delete process.env.COLLECT_API_TOKEN;
    else process.env.COLLECT_API_TOKEN = originalToken;
  });

  it('requires a bearer token and returns 409 for a concurrent collection', async () => {
    const server = createWorkerServer(new TaskCoordinator());
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${address.port}/internal/collect`;
    const gate = deferred();
    mocks.collect.mockReturnValue(gate.promise);
    try {
      expect((await fetch(url, { method: 'POST' })).status).toBe(401);
      const first = fetch(url, { method: 'POST', headers: { Authorization: 'Bearer test-token' } });
      await vi.waitFor(() => expect(mocks.collect).toHaveBeenCalledOnce());
      const conflict = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer test-token' } });
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toEqual({ error: 'Сбор уже выполняется' });
      gate.resolve({ totalChannels: 0, successCount: 0, errorCount: 0, totalPosts: 0, totalSnapshots: 0, durationMs: 1 });
      expect((await first).status).toBe(200);
      expect(mocks.collect).toHaveBeenCalledOnce();
    } finally {
      gate.resolve({});
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('responds 200 to unauthenticated GET /health while protecting other routes', async () => {
    const server = createWorkerServer(new TaskCoordinator());
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    try {
      const healthRes = await fetch(`${baseUrl}/health`, { method: 'GET' });
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({ status: 'ok' });

      const postHealth = await fetch(`${baseUrl}/health`, { method: 'POST' });
      expect(postHealth.status).toBe(401);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('returns the added channel after a failed initial backfill and records its error', async () => {
    const server = createWorkerServer(new TaskCoordinator());
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    const channel = { id: 25, title: 'Test channel', username: 'example_channel' };
    const client = {};
    mocks.add.mockResolvedValueOnce(channel);
    mocks.client.mockResolvedValueOnce(client);
    mocks.backfill.mockRejectedValueOnce(new Error('Timeout with test-token'));

    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/internal/channels`, {
        method: 'POST',
        headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: ' @example_channel ', isMine: true }),
      });

      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({ channelId: channel.id });
      expect(mocks.add).toHaveBeenCalledExactlyOnceWith('@example_channel', true);
      expect(mocks.backfill).toHaveBeenCalledExactlyOnceWith(client, channel, true, expect.any(AbortSignal));
      expect(logger.warn).toHaveBeenCalledExactlyOnceWith('Initial channel backfill failed', { channelId: channel.id });
      expect(prisma.channel.update).toHaveBeenCalledExactlyOnceWith({
        where: { id: channel.id },
        data: { lastError: 'Timeout with [скрыто]' },
      });
      expect(mocks.materialize).not.toHaveBeenCalled();
      expect(mocks.evaluateFraud).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('keeps the added channel and skips backfill if the worker shuts down after adding it', async () => {
    const coordinator = new TaskCoordinator();
    const channel = { id: 25, title: 'Test channel', username: 'example_channel' };
    mocks.add.mockImplementationOnce(async () => {
      coordinator.requestShutdown();
      return channel;
    });

    await expect(addChannelWithInitialBackfill(coordinator, '@example_channel')).resolves.toBe(channel);
    expect(mocks.client).not.toHaveBeenCalled();
    expect(mocks.backfill).not.toHaveBeenCalled();
    expect(mocks.materialize).not.toHaveBeenCalled();
    expect(mocks.evaluateFraud).not.toHaveBeenCalled();
    expect(prisma.channel.update).not.toHaveBeenCalled();
  });
});
