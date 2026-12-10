import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { parseBreakdown, parseNotificationsPercent } from '@/lib/demographics';
import { resolveRequestNiche } from '@/lib/user-niches';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await verifyBearerToken(req);
    if (!auth.authorized) return auth.response;

    const { id } = await context.params;
    const channelId = Number(id);
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(channelId) || channelId > 2147483647) {
      return NextResponse.json({ error: 'Некорректный ID канала' }, { status: 400 });
    }
    if (auth.userId === null) {
      const channel = await prisma.channel.findUnique({ where: { id: channelId }, select: { id: true } });
      if (!channel) return NextResponse.json({ error: 'Канал не найден' }, { status: 404 });
    } else {
      const { nicheId } = await resolveRequestNiche(req, auth.userId);
      if (nicheId === null) return NextResponse.json({ error: 'Канал не найден' }, { status: 404 });
      const subscription = await prisma.userChannel.findFirst({
        where: { userId: auth.userId, nicheId, channelId },
        select: { channelId: true },
      });
      if (!subscription) return NextResponse.json({ error: 'Канал не найден' }, { status: 404 });
    }
    const latest = await prisma.audienceDemographics.findFirst({
      where: { channelId }, orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
      select: { capturedAt: true, languageBreakdown: true, notificationsEnabledPercent: true },
    });
    if (!latest) return NextResponse.json({ demographics: null });
    const languages = parseBreakdown(latest.languageBreakdown);
    if (!languages) {
      logger.warn('Invalid demographics snapshot', { channelId });
      return NextResponse.json({ error: 'Данные демографии повреждены' }, { status: 500 });
    }
    const notificationsEnabledPercent = parseNotificationsPercent(latest.notificationsEnabledPercent);
    if (latest.notificationsEnabledPercent !== null && latest.notificationsEnabledPercent !== undefined && notificationsEnabledPercent === null) {
      logger.warn('Invalid demographics snapshot: corrupted notificationsEnabledPercent', { channelId });
      return NextResponse.json({ error: 'Данные демографии повреждены' }, { status: 500 });
    }
    return NextResponse.json({ demographics: {
      capturedAt: latest.capturedAt.toISOString(),
      languages,
      countries: null,
      geographyStatus: 'unsupported',
      notificationsEnabledPercent,
    } });
  } catch {
    logger.error('GET demographics failed');
    return NextResponse.json({ error: 'Не удалось загрузить демографию' }, { status: 500 });
  }
}
