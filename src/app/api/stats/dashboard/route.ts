import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { getDashboardStats } from '@/lib/dashboard';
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
      const effectiveNicheId = nicheCtx.nicheId ?? -1;
      const cacheKey = `dashboard:${auth.userId}:${effectiveNicheId}`;
      const cached = metricsCache.get(cacheKey);
      if (cached) {
        return NextResponse.json(cached);
      }

      const stats = await getDashboardStats(auth.userId, effectiveNicheId);
      metricsCache.set(cacheKey, stats);
      return NextResponse.json(stats);
    }

    const cacheKey = 'dashboard';
    const cached = metricsCache.get(cacheKey);
    if (cached) {
      return NextResponse.json(cached);
    }

    const stats = await getDashboardStats();
    metricsCache.set(cacheKey, stats);
    return NextResponse.json(stats);
  } catch (error: unknown) {
    logger.error('GET /api/stats/dashboard error:', undefined, error);
    const message = error instanceof Error && error.message ? error.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
