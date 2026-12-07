import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyBearerToken } from '@/lib/auth';
import { resolveRequestNiche } from '@/lib/user-niches';

export async function GET(req: NextRequest) {
  try {
    const auth = await verifyBearerToken(req);
    if (!auth.authorized) return auth.response;
    let nicheFilter: { userId?: number; nicheId?: number } = {};
    if (auth.userId !== null) {
      const nicheCtx = await resolveRequestNiche(req, auth.userId);
      if (nicheCtx.nicheId === null) {
        return NextResponse.json(null);
      }
      nicheFilter = { userId: auth.userId, nicheId: nicheCtx.nicheId };
    }

    const latestTrendReport = await prisma.aiReport.findFirst({
      where: {
        type: 'trend',
        ...nicheFilter,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!latestTrendReport) {
      return NextResponse.json(null);
    }

    let parsedContent: unknown;
    try {
      parsedContent = JSON.parse(latestTrendReport.content);
    } catch (e) {
      logger.error('Failed to parse saved trend report', undefined, e);
      return NextResponse.json(null);
    }
    if (!parsedContent || typeof parsedContent !== 'object' || Array.isArray(parsedContent) ||
        !('trends' in parsedContent) || !Array.isArray(parsedContent.trends)) {
      logger.error('Invalid saved trend report shape', { reportId: latestTrendReport.id });
      return NextResponse.json(null);
    }

    return NextResponse.json({
      createdAt: latestTrendReport.createdAt,
      data: parsedContent
    });
  } catch (error: unknown) {
    logger.error('Failed to fetch trends:', undefined, error);
    return NextResponse.json({ error: 'Failed to fetch trends' }, { status: 500 });
  }
}
