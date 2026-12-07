import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { getBestTimeRecommendation } from '@/lib/metrics';
import { bestTimeCache } from '@/lib/cache';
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
        return NextResponse.json(null);
      }
      const cacheKey = `best-time:${auth.userId}:${nicheCtx.nicheId}`;
      const cached = bestTimeCache.get(cacheKey);
      if (cached) {
        return NextResponse.json(cached);
      }

      const recommendation = await getBestTimeRecommendation(auth.userId, nicheCtx.nicheId);
      bestTimeCache.set(cacheKey, recommendation);
      return NextResponse.json(recommendation);
    }

    const cacheKey = 'best-time';
    const cached = bestTimeCache.get(cacheKey);
    if (cached) {
      return NextResponse.json(cached);
    }

    const recommendation = await getBestTimeRecommendation();
    bestTimeCache.set(cacheKey, recommendation);
    return NextResponse.json(recommendation);
  } catch (error: unknown) {
    logger.error('GET /api/stats/best-time error:', undefined, error);
    const message = error instanceof Error && error.message ? error.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
