import { logger } from '../logger';
import { prisma } from '../prisma';
import type { ContentPlanRecommendations } from '../types';
import { findUserMyChannel } from '../user-channels';
import { getBestTimeRecommendation } from './best-time';
import { buildContentPlanFormatGuidance, suggestNextPublishSlots } from './content-plan';

const MY_CHANNEL_LOOKBACK_DAYS = 60;

export async function loadContentPlanRecommendations(
  userId: number,
  items: ReadonlyArray<{ plannedFor: Date | string | null }>,
  nicheId: number,
  source: 'saved' | 'drafts',
): Promise<ContentPlanRecommendations> {
  const existingPlannedDates = items.map(item => item.plannedFor);
  let bestTime = null;
  try {
    bestTime = await getBestTimeRecommendation(userId, nicheId);
  } catch (error) {
    logger.warn(`GET /api/posts/${source} failed to load best-time recommendations:`, {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const slots = suggestNextPublishSlots(bestTime, existingPlannedDates, new Date(), 4);

  let formatGuidance = null;
  try {
    const myChannel = await findUserMyChannel(userId, nicheId);
    if (myChannel && typeof prisma.post?.findMany === 'function') {
      const since = new Date(Date.now() - MY_CHANNEL_LOOKBACK_DAYS * 86_400_000);
      const [myPosts, latestSnapshot] = await Promise.all([
        prisma.post.findMany({
          where: {
            channelId: myChannel.id,
            publishedAt: { gte: since },
          },
          orderBy: { publishedAt: 'desc' },
          take: 200,
          select: {
            publishedAt: true,
            text: true,
            views: true,
            reactions: true,
            comments: true,
            forwards: true,
            subscribersAtPublish: true,
            contentType: true,
          },
        }),
        typeof prisma.snapshot?.findFirst === 'function'
          ? prisma.snapshot.findFirst({
              where: { channelId: myChannel.id },
              orderBy: { collectedAt: 'desc' },
              select: { membersCount: true },
            })
          : Promise.resolve(null),
      ]);

      formatGuidance = buildContentPlanFormatGuidance(
        {
          id: myChannel.id,
          title: myChannel.title,
          lastCollectedAt: myChannel.lastCollectedAt,
          posts: myPosts,
          subscribersCount: latestSnapshot?.membersCount ?? null,
        },
        slots,
      );
    }
  } catch (error) {
    logger.warn(`GET /api/posts/${source} failed to compute myChannel format guidance:`, {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return { slots, formatGuidance };
}
