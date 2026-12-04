import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyBearerToken } from '@/lib/auth';
import { metricsCache } from '@/lib/cache';
import { resolveRequestNiche } from '@/lib/user-niches';

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await verifyBearerToken(req);
    if (!authCheck.authorized) return authCheck.response;
    const { id } = await params;
    const channelId = parseInt(id, 10);
    if (isNaN(channelId)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 });
    }

    const body = await req.json();
    const { isFavorite } = body;

    if (authCheck.userId && typeof prisma.userChannel?.update === 'function') {
      const nicheCtx = await resolveRequestNiche(req, authCheck.userId);
      if (nicheCtx.nicheId === null) {
        return NextResponse.json({ error: 'Сначала выберите нишу' }, { status: 400 });
      }
      const updatedSub = await prisma.userChannel.update({
        where: { nicheId_channelId: { nicheId: nicheCtx.nicheId, channelId } },
        data: { isFavorite: Boolean(isFavorite) },
      });
      metricsCache.invalidate();
      return NextResponse.json({ success: true, isFavorite: updatedSub.isFavorite });
    }

    const channel = await prisma.channel.update({
      where: { id: channelId },
      data: { isFavorite: Boolean(isFavorite) }
    });
    metricsCache.invalidate();

    return NextResponse.json({ success: true, isFavorite: channel.isFavorite });
  } catch (error: unknown) {
    logger.error('Failed to update favorite status:', undefined, error);
    return NextResponse.json(
      { error: error instanceof Error && error.message ? error.message : 'Ошибка обновления избранного' },
      { status: 500 }
    );
  }
}
