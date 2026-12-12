import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { handleChannelError, isTelegramSessionAuthError, sendChannelDisabledAlert } from '../retry-policy';
import { updateChannelErrorState } from '../persister';
import { logger } from '../../lib/logger';

vi.mock('../persister', () => ({
  updateChannelErrorState: vi.fn(),
}));

vi.mock('../../lib/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

// Mock global fetch for Telegram alerts
const globalFetch = vi.fn<typeof fetch>();

describe('retry-policy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalFetch.mockReset();
    vi.stubGlobal('fetch', globalFetch);
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
    vi.stubEnv('TELEGRAM_CHAT_ID', 'test-chat');
    vi.stubEnv('CHANNEL_MAX_CONSECUTIVE_ERRORS', '10');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('increments consecutiveErrors and does NOT disable channel if under threshold', async () => {
    const channel = { id: 1, title: 'Test', username: 'test', tgId: null, consecutiveErrors: 5 };
    const error = new Error('Some API error');
    
    const shouldDisable = await handleChannelError(channel, error);
    
    expect(shouldDisable).toBe(false);
    expect(updateChannelErrorState).toHaveBeenCalledWith(1, 'Some API error', 6, false);
    expect(logger.error).toHaveBeenCalled();
    expect(globalFetch).not.toHaveBeenCalled(); // No alert sent since it's not disabled
  });

  it('disables channel and sends alert when threshold is reached', async () => {
    const channel = { id: 2, title: 'Test 2', username: 'test2', tgId: null, consecutiveErrors: 9 };
    const error = new Error('Fatal error');
    
    globalFetch.mockResolvedValueOnce(new Response(null));

    const shouldDisable = await handleChannelError(channel, error);
    
    expect(shouldDisable).toBe(true);
    expect(updateChannelErrorState).toHaveBeenCalledWith(2, 'Fatal error', 10, true);
    expect(logger.warn).toHaveBeenCalledWith(
      'Channel error threshold reached',
      expect.objectContaining({ channelId: 2, consecutiveErrors: 10 })
    );
    expect(globalFetch).toHaveBeenCalledTimes(1);
    expect(globalFetch).toHaveBeenCalledWith(
      'https://api.telegram.org/bottest-token/sendMessage',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('redacts worker credentials and both forms of the database password before storing and sending an error', async () => {
    vi.stubEnv('TG_SESSION', 'test-session');
    vi.stubEnv('TG_SESSION_LOCAL', 'test-session-local');
    vi.stubEnv('TG_API_HASH', 'test-api-hash');
    vi.stubEnv('COLLECT_API_TOKEN', 'test-collect-token');
    vi.stubEnv('OPENROUTER_API_KEY', 'test-ai-key');
    const databaseUrl = 'postgresql://testuser:p%40@db.test/db';
    vi.stubEnv('DATABASE_URL', databaseUrl);
    const secrets = [
      'test-session', 'test-session-local', 'test-api-hash', 'test-collect-token',
      'test-ai-key', 'test-token', databaseUrl, 'p%40', 'p@',
    ];
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    globalFetch.mockResolvedValueOnce(new Response(null));

    const channel = { id: 5, title: '<script>&', username: 'bad<&>', tgId: null, consecutiveErrors: 9 };
    await expect(handleChannelError(channel, new Error(`<error> & ${secrets.join(' ')}`))).resolves.toBe(true);

    const safeError = `<error> & ${secrets.map(() => '[скрыто]').join(' ')}`;
    expect(updateChannelErrorState).toHaveBeenCalledWith(5, safeError, 10, true);
    expect(logger.error).toHaveBeenCalledWith('Channel processing failed', { title: channel.title }, new Error(safeError));
    const body = globalFetch.mock.calls[0]?.[1]?.body;
    expect(body).toEqual(expect.stringContaining('<b>&lt;script&gt;&amp;</b>'));
    expect(body).toEqual(expect.stringContaining('(@bad&lt;&amp;&gt;)'));
    expect(body).toEqual(expect.stringContaining(`<pre>&lt;error&gt; &amp; ${secrets.map(() => '[скрыто]').join(' ')}</pre>`));
    expect(body).toEqual(expect.stringContaining('"parse_mode":"HTML"'));
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(globalFetch.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('reports Telegram rejection and request failure without logging the token URL', async () => {
    const url = 'https://api.telegram.org/bottest-token/sendMessage';
    globalFetch.mockResolvedValueOnce(new Response(url, { status: 400 }))
      .mockRejectedValueOnce(new DOMException(`Timed out at ${url}`, 'TimeoutError'));

    await sendChannelDisabledAlert('Test', '@test', 10, 'Telegram error');
    await sendChannelDisabledAlert('Test', '@test', 10, 'Telegram error');

    expect(vi.mocked(logger.warn).mock.calls).toEqual([
      ['Telegram channel disabled alert was rejected', { status: 400 }],
      ['Telegram channel disabled alert request failed'],
    ]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each([
    ['text error', 'text error'],
    [null, 'null'],
    [{ message: 'Telegram error' }, 'Telegram error'],
    [{ message: '' }, '[object Object]'],
  ])('extracts a safe message from %s', async (error, expected) => {
    const channel = { id: 3, title: 'Test 3', username: 'test3', tgId: null, consecutiveErrors: 0 };
    expect(await handleChannelError(channel, error)).toBe(false);
    expect(updateChannelErrorState).toHaveBeenCalledWith(3, expected, 1, false);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('recognizes Telegram session auth errors and does not increment channel consecutiveErrors or disable channel', async () => {
    const channel = { id: 4, title: 'Test 4', username: 'test4', tgId: null, consecutiveErrors: 9 };
    const authError = new Error(
      'The specified authorization key is not registered in the system (for example, a PFS temporary key has expired). (caused by contacts.ResolveUsername)'
    );

    expect(isTelegramSessionAuthError(authError)).toBe(true);
    expect(isTelegramSessionAuthError({ errorMessage: 'AUTH_KEY_UNREGISTERED', message: 'RPC error' })).toBe(true);
    expect(isTelegramSessionAuthError(new Error('CHANNEL_PRIVATE'))).toBe(false);

    const shouldDisable = await handleChannelError(channel, authError);
    expect(shouldDisable).toBe(false);
    expect(updateChannelErrorState).not.toHaveBeenCalled();
    expect(globalFetch).not.toHaveBeenCalled();
  });
});
