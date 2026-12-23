import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TelegramClient } from 'telegram';
import { logger } from '../../lib/logger';
import { disconnectTelegramClient, getTelegramClient, getTelegramCredentials, isLocalWorkerMode } from '../client';

const constructed = vi.hoisted(() => vi.fn());

vi.mock('telegram', async (importOriginal) => {
  const actual = await importOriginal<typeof import('telegram')>();
  return {
    TelegramClient: class extends actual.TelegramClient {
      constructor(...args: ConstructorParameters<typeof actual.TelegramClient>) {
        super(...args);
        constructed();
      }
    },
  };
});

describe('Telegram worker client credentials & local session isolation', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.TG_API_ID = '123456';
    process.env.TG_API_HASH = 'abcdef1234567890';
    delete process.env.TG_SESSION;
    delete process.env.TG_SESSION_LOCAL;
    delete process.env.WORKER_LOCAL_MODE;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('uses TG_SESSION in standard server mode', () => {
    process.env.TG_SESSION = 'server-session-string';
    process.env.TG_SESSION_LOCAL = 'local-session-string';

    const creds = getTelegramCredentials();
    expect(creds.localMode).toBe(false);
    expect(creds.sessionString).toBe('server-session-string');
  });

  it('strictly uses TG_SESSION_LOCAL and ignores TG_SESSION in local worker mode', () => {
    process.env.WORKER_LOCAL_MODE = 'true';
    process.env.TG_SESSION = 'server-session-string';
    process.env.TG_SESSION_LOCAL = 'local-session-string';

    expect(isLocalWorkerMode()).toBe(true);
    const creds = getTelegramCredentials();
    expect(creds.localMode).toBe(true);
    expect(creds.sessionString).toBe('local-session-string');
  });

  it('refuses to fall back to server TG_SESSION when WORKER_LOCAL_MODE=true and TG_SESSION_LOCAL is missing', () => {
    process.env.WORKER_LOCAL_MODE = 'true';
    process.env.TG_SESSION = 'server-session-string';

    expect(() => getTelegramCredentials()).toThrow(/TG_SESSION_LOCAL is required in local worker mode/);
  });
});

describe('shared Telegram worker client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TG_API_ID', '123456');
    vi.stubEnv('TG_API_HASH', 'test');
    vi.stubEnv('TG_SESSION', '');
    vi.stubEnv('TG_SESSION_LOCAL', '');
    vi.stubEnv('WORKER_LOCAL_MODE', 'false');
    vi.spyOn(TelegramClient.prototype, 'connected', 'get').mockReturnValue(true);
    vi.spyOn(TelegramClient.prototype, 'connect').mockResolvedValue(true);
    vi.spyOn(TelegramClient.prototype, 'disconnect').mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await disconnectTelegramClient();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('shares one pending connection and reuses the connected client', async () => {
    const first = getTelegramClient();
    const second = getTelegramClient();
    expect(second).toBe(first);
    const client = await first;
    expect(await getTelegramClient()).toBe(client);
    expect(constructed).toHaveBeenCalledOnce();
    expect(client.connect).toHaveBeenCalledOnce();
  });

  it('waits for stale client cleanup before constructing a single replacement', async () => {
    const stale = await getTelegramClient();
    vi.spyOn(stale, 'connected', 'get').mockReturnValue(false);
    const gate = Promise.withResolvers<void>();
    vi.mocked(stale.disconnect).mockReturnValueOnce(gate.promise);

    const first = getTelegramClient();
    const second = getTelegramClient();
    expect(stale.disconnect).toHaveBeenCalledOnce();
    expect(constructed).toHaveBeenCalledOnce();
    gate.resolve();

    const replacement = await first;
    expect(replacement).not.toBe(stale);
    expect(await second).toBe(replacement);
    expect(constructed).toHaveBeenCalledTimes(2);
  });

  it('preserves the connect error even if cleanup fails and allows a clean retry', async () => {
    const failure = new Error('connection failed');
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    vi.mocked(TelegramClient.prototype.connect).mockRejectedValueOnce(failure);
    vi.mocked(TelegramClient.prototype.disconnect).mockRejectedValueOnce(new Error('private details'));
    await expect(getTelegramClient()).rejects.toBe(failure);
    expect(TelegramClient.prototype.disconnect).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith('Could not fully dispose of discarded Telegram client');

    const next = await getTelegramClient();
    expect(await getTelegramClient()).toBe(next);
    expect(constructed).toHaveBeenCalledTimes(2);
  });

  it('does not repeat cleanup when a pending connection fails during shutdown', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    vi.mocked(TelegramClient.prototype.connect).mockRejectedValueOnce(new Error('connection failed'));
    const pending = getTelegramClient();
    const closing = disconnectTelegramClient();
    await expect(pending).rejects.toThrow('connection failed');
    await expect(closing).resolves.toBeUndefined();
    expect(TelegramClient.prototype.disconnect).toHaveBeenCalledOnce();
  });

  it('finishes connecting before shutdown and blocks new connections until cleanup completes', async () => {
    const connect = Promise.withResolvers<boolean>();
    const disconnect = Promise.withResolvers<void>();
    vi.mocked(TelegramClient.prototype.connect).mockReturnValueOnce(connect.promise);
    vi.mocked(TelegramClient.prototype.disconnect).mockReturnValueOnce(disconnect.promise);
    const pending = getTelegramClient();
    const closing = disconnectTelegramClient();
    const next = getTelegramClient();
    expect(TelegramClient.prototype.disconnect).not.toHaveBeenCalled();

    connect.resolve(true);
    const first = await pending;
    expect(first.disconnect).toHaveBeenCalledOnce();
    expect(constructed).toHaveBeenCalledOnce();
    disconnect.resolve();
    await closing;
    expect(await next).not.toBe(first);
    expect(constructed).toHaveBeenCalledTimes(2);
  });
});
