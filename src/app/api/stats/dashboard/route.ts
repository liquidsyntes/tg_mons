import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { getDashboardStats } from '@/lib/dashboard';
import { metricsCache } from '@/lib/cache';
import { getActiveSession } from '@/lib/users';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getActiveSession();
    if (session.userId !== null) {
      const nicheCtx = await resolveRequestNiche(req, session.userId);
      const effectiveNicheId = nicheCtx.nicheId ?? -1;
      const cacheKey = `dashboard:${session.userId}:${effectiveNicheId}`;
      const cached = metricsCache.get(cacheKey);
      if (cached) {
        return NextResponse.json(cached);
      }

      const stats = await getDashboardStats(session.userId, effectiveNicheId);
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
