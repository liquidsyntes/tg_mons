import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { getChannelDetailStats, parseStatsPeriod } from '@/lib/metrics';
import { metricsCache } from '@/lib/cache';
import { verifyBearerToken } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { resolveRequestNiche } from '@/lib/user-niches';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const auth = await verifyBearerToken(req);
    if (!auth.authorized) return auth.response;

    const { id } = await context.params;
    const channelId = parseInt(id, 10);
    if (isNaN(channelId)) {
      return NextResponse.json({ error: 'Некорректный ID канала' }, { status: 400 });
    }

    const { searchParams } = new URL(req.url);
    const period = parseStatsPeriod(searchParams.get('period'));

    if (auth.userId !== null) {
      const nicheCtx = await resolveRequestNiche(req, auth.userId);
      let effectiveNicheId = nicheCtx.nicheId;
      let effectiveNicheName = nicheCtx.niche?.name ?? null;

      if (typeof prisma?.userChannel?.findUnique === 'function') {
        const inActiveNiche =
          effectiveNicheId !== null
            ? await prisma.userChannel.findUnique({
                where: { nicheId_channelId: { nicheId: effectiveNicheId, channelId } },
                select: { userId: true },
              })
            : null;
        if ((!inActiveNiche || inActiveNiche.userId !== auth.userId) && typeof prisma.userChannel.findFirst === 'function') {
          const anySub = await prisma.userChannel.findFirst({
            where: { userId: auth.userId, channelId },
            include: { userNiche: { select: { id: true, name: true, isArchived: true } } },
            orderBy: [{ isActive: 'desc' }, { isMine: 'desc' }, { id: 'asc' }],
          });
          if (anySub && !anySub.userNiche.isArchived) {
            effectiveNicheId = anySub.userNiche.id;
            effectiveNicheName = anySub.userNiche.name;
          }
        }
      }

      const cacheKey =
        effectiveNicheId !== null
          ? `channel:${auth.userId}:${effectiveNicheId}:${channelId}:${period}`
          : `channel:${auth.userId}:${channelId}:${period}`;
      const cached = metricsCache.get(cacheKey);
      if (cached) {
        return NextResponse.json(cached);
      }

      const detailStats = await getChannelDetailStats(
        channelId,
        period,
        auth.userId,
        effectiveNicheId,
        effectiveNicheName,
      );
      if (!detailStats) {
        return NextResponse.json({ error: 'Канал не найден' }, { status: 404 });
      }

      metricsCache.set(cacheKey, detailStats);
      return NextResponse.json(detailStats);
    }

    const cacheKey = `channel:${channelId}:${period}`;
    const cached = metricsCache.get(cacheKey);
    if (cached) {
      return NextResponse.json(cached);
    }

    const detailStats = await getChannelDetailStats(channelId, period);
    if (!detailStats) {
      return NextResponse.json({ error: 'Канал не найден' }, { status: 404 });
    }

    metricsCache.set(cacheKey, detailStats);
    return NextResponse.json(detailStats);
  } catch (error: unknown) {
    logger.error('GET /api/stats/channel/[id] error:', undefined, error);
    const message = error instanceof Error && error.message ? error.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
