import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isClearlyEventDigest } from '@/lib/events/digest';
import { isSameEvent } from '@/lib/events/matching';
import { verifyBearerToken } from '@/lib/auth';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = await verifyBearerToken(req);
    if (!auth.authorized) return auth.response;
    const userId = auth.userId;

    let userChannelIds: number[] | null = null;
    if (userId !== null) {
      const nicheCtx = await resolveRequestNiche(req, userId);
      if (nicheCtx.nicheId === null) {
        return NextResponse.json({ events: [] });
      }
      const subs = await prisma.userChannel.findMany({
        where: { userId, nicheId: nicheCtx.nicheId, isActive: true },
        select: { channelId: true },
      });
      if (subs.length === 0) return NextResponse.json({ events: [] });
      userChannelIds = subs.map((sub) => sub.channelId);
    }

    const mentionFilter = userChannelIds === null ? undefined : { post: { channelId: { in: userChannelIds } } };
    const events = await prisma.event.findMany({
      where: {
        dismissedAt: null,
        ...(userId !== null ? { dismissedByUsers: { none: { userId } } } : {}),
        ...(mentionFilter ? { mentions: { some: mentionFilter } } : {}),
      },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      include: {
        mentions: {
          where: mentionFilter,
          include: {
            post: {
              include: {
                channel: true,
                image: { select: { postId: true } },
              }
            }
          }
        }
      }
    });

    const filteredEvents = events.flatMap(event => {
      const mentions = event.mentions.filter(mention => !isClearlyEventDigest(mention.post.text));
      return mentions.length === 0 && (userId !== null || event.mentions.length > 0)
        ? []
        : [{ ...event, mentions }];
    });

    const visibleEvents: typeof filteredEvents = [];
    for (const event of filteredEvents) {
      const existing = visibleEvents.find(candidate => isSameEvent(candidate, event));
      if (!existing) {
        visibleEvents.push(event);
        continue;
      }
      const linkedPostIds = new Set(existing.mentions.map(mention => mention.postId));
      existing.mentions.push(...event.mentions.filter(mention => !linkedPostIds.has(mention.postId)));
    }

    const eventsWithImages = visibleEvents.map(event => {
      const imagePostId = event.mentions.find(mention => mention.post.image)?.post.id;
      return { ...event, imageUrl: imagePostId ? `/api/posts/${imagePostId}/image` : null };
    });

    const responseBody = JSON.stringify({ events: eventsWithImages }, (key, value) =>
      typeof value === 'bigint' ? value.toString() : value
    );

    return new NextResponse(responseBody, {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error: unknown) {
    logger.error('Error fetching events:', undefined, error);
    return NextResponse.json(
      { error: error instanceof Error && error.message ? error.message : 'Internal Server Error' },
      { status: 500 }
    );
  }
}
