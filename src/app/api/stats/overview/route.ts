import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { getOverviewStats } from '@/lib/metrics';
import { metricsCache } from '@/lib/cache';
import { verifyBearerToken } from '@/lib/auth';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = await verifyBearerToken(req);
    if (!auth.authorized) return auth.response;
    if (auth.userId !== null) {
      const nicheCtx = await resolveRequestNiche(req, auth.userId);
      if (nicheCtx.nicheId === null) {
        return NextResponse.json({
          myChannel: null,
          channels: [],
          totalChannels: 0,
          activeChannels: 0,
          lastGlobalUpdate: null,
        });
      }
      const cacheKey = `overview:${auth.userId}:${nicheCtx.nicheId}`;
      const cached = metricsCache.get(cacheKey);
      if (cached) {
        return NextResponse.json(cached);
      }

      const stats = await getOverviewStats(auth.userId, nicheCtx.nicheId);
      metricsCache.set(cacheKey, stats);
      return NextResponse.json(stats);
    }

    const cacheKey = 'overview';
    const cached = metricsCache.get(cacheKey);
    if (cached) {
      return NextResponse.json(cached);
    }

    const stats = await getOverviewStats();
    metricsCache.set(cacheKey, stats);
    return NextResponse.json(stats);
  } catch (error: unknown) {
    logger.error('GET /api/stats/overview error:', undefined, error);
    const message = error instanceof Error && error.message ? error.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
