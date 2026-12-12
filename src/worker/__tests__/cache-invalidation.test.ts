import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../lib/logger';
import { invalidateWebCacheBestEffort } from '../cache-invalidation';

vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));

const fetchWeb = vi.fn<typeof fetch>();

describe('invalidateWebCacheBestEffort', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchWeb.mockReset();
    vi.stubGlobal('fetch', fetchWeb);
    vi.stubEnv('WEB_INTERNAL_URL', 'http://web.test:4000///');
    vi.stubEnv('COLLECT_API_TOKEN', 'test-token');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('normalizes the web URL, bounds the request and checks the HTTP status', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    fetchWeb.mockResolvedValueOnce(new Response(null, { status: 503 }));

    await invalidateWebCacheBestEffort();

    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(fetchWeb).toHaveBeenCalledWith('http://web.test:4000/api/internal/invalidate-cache', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token' },
      signal: expect.any(AbortSignal),
    });
    expect(logger.warn).toHaveBeenCalledWith('Web cache invalidation was rejected', { status: 503 });
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('logs a timed-out request and resolves', async () => {
    fetchWeb.mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'));

    await expect(invalidateWebCacheBestEffort()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('Failed to invalidate web cache');
  });

  it.each(['WEB_INTERNAL_URL', 'COLLECT_API_TOKEN'])('skips the request without %s', async variable => {
    vi.stubEnv(variable, undefined);

    await invalidateWebCacheBestEffort();

    expect(fetchWeb).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
