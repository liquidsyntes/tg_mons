import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma, SeedClient, StringSession, connect, deleteMany } = vi.hoisted(() => {
  const deleteMany = vi.fn();
  const tx = {
    post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    mention: { findMany: vi.fn().mockResolvedValue([]), deleteMany, createMany: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn((callback: (client: typeof tx) => Promise<number>) => callback(tx)),
    mention: tx.mention,
    channel: {
      create: vi.fn().mockResolvedValue({ id: 1 }),
      deleteMany,
      findUniqueOrThrow: vi.fn().mockResolvedValue({ username: 'test_channel' }),
    },
    post: { create: vi.fn(), deleteMany, findMany: vi.fn().mockResolvedValue([]) },
    snapshot: { create: vi.fn(), deleteMany },
    $disconnect: vi.fn(),
  };
  return {
    prisma,
    deleteMany,
    SeedClient: vi.fn(class {
      channel = prisma.channel;
      post = prisma.post;
      snapshot = prisma.snapshot;
      $disconnect = prisma.$disconnect;
    }),
    StringSession: vi.fn(class {
      constructor(readonly value: string) {}
    }),
    connect: vi.fn(),
  };
});

vi.mock('@prisma/client', () => ({ PrismaClient: SeedClient }));
vi.mock('../lib/prisma', () => ({ prisma }));
vi.mock('../worker/env', () => ({ loadEnvFileIfPresent: vi.fn() }));
vi.mock('telegram', () => ({ Rich: { toPlainText: () => 'Статья @partner' }, TelegramClient: class {
  connect = connect;
  destroy = vi.fn();
} }));
vi.mock('telegram/sessions/index.js', () => ({ StringSession }));
vi.mock('../worker/fetcher', () => ({
  resolveChannelEntity: vi.fn().mockResolvedValue('test_channel'),
  fetchChannelMessages: vi.fn().mockResolvedValue([{ id: 42, richMessage: { part: false } }]),
}));

const originalArgv = process.argv;
const originalExitCode = process.exitCode;

function setArgs(...args: string[]): void {
  process.argv = [...originalArgv.slice(0, 2), ...args];
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = originalExitCode;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('destructive seed', () => {
  it.each([
    { mode: 'production', confirmation: 'true', args: ['--confirm-destructive'], error: /NODE_ENV=production/ },
    { mode: 'development', confirmation: undefined, args: [], error: /ALLOW_DESTRUCTIVE_SEED=true/ },
    { mode: 'development', confirmation: 'TRUE', args: ['--confirm-destructive=false'], error: /ALLOW_DESTRUCTIVE_SEED=true/ },
  ])('rejects $mode with confirmation $confirmation before creating Prisma', async ({ mode, confirmation, args, error }) => {
    vi.stubEnv('NODE_ENV', mode);
    vi.stubEnv('ALLOW_DESTRUCTIVE_SEED', confirmation);
    setArgs(...args);
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('seed exited'); });

    await expect(import('../../prisma/seed')).rejects.toThrow('seed exited');
    expect(exit).toHaveBeenCalledWith(1);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(error));
    expect(SeedClient).not.toHaveBeenCalled();
  });

  it.each([
    { confirmation: 'true', args: [] },
    { confirmation: undefined, args: ['--confirm-destructive'] },
  ])('permits a confirmed development seed with $confirmation and $args', async ({ confirmation, args }) => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('ALLOW_DESTRUCTIVE_SEED', confirmation);
    setArgs(...args);

    await import('../../prisma/seed');
    await vi.waitFor(() => expect(prisma.$disconnect).toHaveBeenCalledOnce());
    expect(deleteMany).toHaveBeenCalledTimes(3);
  });
});

describe('article backfill CLI', () => {
  beforeEach(() => {
    vi.stubEnv('TG_API_ID', '123456');
    vi.stubEnv('TG_API_HASH', 'test-hash');
    vi.stubEnv('TG_SESSION', 'server-session');
    vi.stubEnv('TG_SESSION_LOCAL', 'local-session');
    vi.stubEnv('WORKER_LOCAL_MODE', undefined);
  });

  async function runBackfill(...args: string[]): Promise<void> {
    setArgs(...args);
    await import('../../scripts/backfill-articles');
    await vi.waitFor(() => expect(prisma.$disconnect).toHaveBeenCalledOnce());
  }

  it('accepts --local and connects with the local session', async () => {
    await runBackfill('--channel-id=1', '--local');

    expect(prisma.channel.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: 1 } });
    expect(StringSession).toHaveBeenCalledExactlyOnceWith('local-session');
    expect(connect).toHaveBeenCalledOnce();
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('"mode":"dry-run"'));
  });

  it('writes article mentions with the stored post date in the recovery transaction', async () => {
    const publishedAt = new Date('2026-06-01T00:00:00Z');
    prisma.post.findMany.mockResolvedValueOnce([{ id: 5, messageId: 42n, publishedAt }]);
    await runBackfill('--channel-id=1', '--apply', '--local');

    expect(prisma.post.findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ publishedAt: true }),
    }));
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(prisma.mention.createMany).toHaveBeenCalledWith({ data: [{
      sourcePostId: 5, sourceChannelId: 1, targetUsername: 'partner', type: 'mention', createdAt: publishedAt,
    }] });
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('"updated":1'));
  });

  it('fails before connecting when the local session is missing', async () => {
    vi.stubEnv('TG_SESSION_LOCAL', undefined);
    await runBackfill('--channel-id=1', '--local');

    expect(StringSession).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('rejects a value on --local before reading the database', async () => {
    await runBackfill('--channel-id=1', '--local=true');

    expect(prisma.channel.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/^Usage:.*\[--local\]$/));
    expect(process.exitCode).toBe(1);
  });
});
