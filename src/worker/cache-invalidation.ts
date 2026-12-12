import { logger } from '../lib/logger';

export async function invalidateWebCacheBestEffort(): Promise<void> {
  const webInternalUrl = process.env.WEB_INTERNAL_URL;
  const token = process.env.COLLECT_API_TOKEN;
  if (!webInternalUrl || !token) {
    logger.warn('Skipping web cache invalidation: WEB_INTERNAL_URL or COLLECT_API_TOKEN is not set');
    return;
  }

  try {
    const response = await fetch(`${webInternalUrl.replace(/\/+$/, '')}/api/internal/invalidate-cache`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (response.ok) {
      logger.info('Successfully invalidated web cache');
    } else {
      logger.warn('Web cache invalidation was rejected', { status: response.status });
    }
  } catch {
    logger.warn('Failed to invalidate web cache');
  }
}
