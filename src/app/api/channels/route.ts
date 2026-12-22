import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { calculateChannelMetrics, getOverviewStats } from '@/lib/metrics';
import { requestWorkerAddChannel, WorkerRequestError } from '@/lib/worker-client';
import { verifyBearerToken } from '@/lib/auth';
import { normalizeChannelTags } from '@/lib/tags';
import { metricsCache, bestTimeCache } from '@/lib/cache';
import { prisma } from '@/lib/prisma';
import {
  parsePositiveNicheId,
  resolveRequestNiche,
  resolveUserNicheContext,
} from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const authCheck = await verifyBearerToken(req);
    if (!authCheck.authorized) return authCheck.response;
    const nicheCtx = authCheck.userId !== null ? await resolveRequestNiche(req, authCheck.userId) : null;
    if (authCheck.userId !== null && nicheCtx?.nicheId === null) {
      return NextResponse.json([]);
    }
    const overview = await getOverviewStats(authCheck.userId, nicheCtx?.nicheId ?? undefined);
    return NextResponse.json(overview.channels);
  } catch (error: unknown) {
    logger.error('GET /api/channels error:', undefined, error);
    return NextResponse.json(
      { error: error instanceof Error && error.message ? error.message : 'Internal Server Error' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const authCheck = await verifyBearerToken(req);
    if (!authCheck.authorized) return authCheck.response;
    const body = await req.json();
    const { input, isMine, tags } = body;

    if (!input || typeof input !== 'string') {
      return NextResponse.json(
        { error: 'Параметр input (username или ссылка) обязателен' },
        { status: 400 }
      );
    }

    let normalizedTags: string[] | undefined;
    if (tags !== undefined) {
      const parsed = normalizeChannelTags(tags);
      if (parsed === null) {
        return NextResponse.json(
          { error: 'Некорректный формат тегов (максимум 10 тегов до 30 символов)' },
          { status: 400 }
        );
      }
      normalizedTags = parsed;
    }

    let targetNicheId: number | null = null;
    let defaultCpmCategory = 'general';
    if (authCheck.userId) {
      const explicitNicheId =
        body.nicheId !== undefined && body.nicheId !== null
          ? parsePositiveNicheId(body.nicheId)
          : null;
      if (body.nicheId !== undefined && body.nicheId !== null && explicitNicheId === null) {
        return NextResponse.json({ error: 'Некорректный ID ниши' }, { status: 400 });
      }
      const nicheCtx =
        explicitNicheId !== null
          ? await resolveUserNicheContext(authCheck.userId, explicitNicheId)
          : await resolveRequestNiche(req, authCheck.userId);
      if (explicitNicheId !== null && nicheCtx.nicheId !== explicitNicheId) {
        return NextResponse.json({ error: 'Ниша не найдена' }, { status: 404 });
      }
      if (nicheCtx.nicheId === null) {
        return NextResponse.json(
          { error: 'Сначала создайте или выберите нишу' },
          { status: 400 }
        );
      }
      targetNicheId = nicheCtx.nicheId;
      defaultCpmCategory = nicheCtx.niche?.defaultCpmCategory ?? 'general';
    }

    const channelId = await requestWorkerAddChannel(input, authCheck.userId ? false : Boolean(isMine));

    if (authCheck.userId && targetNicheId !== null && typeof prisma.userChannel?.upsert === 'function') {
      const userId = authCheck.userId;
      const nicheId = targetNicheId;
      await prisma.$transaction(async (tx) => {
        if (isMine) {
          await tx.userChannel.updateMany({
            where: { nicheId, isMine: true },
            data: { isMine: false },
          });
        }
        await tx.userChannel.upsert({
          where: { nicheId_channelId: { nicheId, channelId } },
          update: {
            isActive: true,
            ...(typeof isMine === 'boolean' ? { isMine } : {}),
            ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
          },
          create: {
            userId,
            nicheId,
            channelId,
            isMine: Boolean(isMine),
            isActive: true,
            niche: defaultCpmCategory,
            ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
          },
        });
        // За время сбора последняя прежняя подписка могла быть удалена.
        await tx.channel.update({ where: { id: channelId }, data: { isActive: true } });
      });
    }

    metricsCache.invalidate();
    bestTimeCache.invalidate();
    const metrics = authCheck.userId
      ? await calculateChannelMetrics(channelId, new Date(), authCheck.userId, targetNicheId)
      : await calculateChannelMetrics(channelId);
    return NextResponse.json(metrics, { status: 201 });
  } catch (error) {
    logger.error('POST /api/channels error:', undefined, error);
    return NextResponse.json(
      { error: error instanceof WorkerRequestError ? error.message : 'Ошибка добавления канала' },
      { status: error instanceof WorkerRequestError ? error.status : 400 }
    );
  }
}
