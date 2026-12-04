import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { parsePostSearchParams, searchPosts } from '@/lib/posts-search';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;
  const params = parsePostSearchParams(request.nextUrl.searchParams);
  if (!params) return NextResponse.json({ error: 'Некорректные параметры поиска' }, { status: 400 });

  try {
    if (auth.userId !== null) {
      const nicheCtx = await resolveRequestNiche(request, auth.userId);
      if (nicheCtx.nicheId === null) {
        const shouldCreatives = Boolean(params.onlyAds || params.type === 'ads' || params.includeCreatives);
        return NextResponse.json(
          params.legacy
            ? { posts: [], total: 0, absoluteTotal: 0, ...(shouldCreatives ? { creativeClusters: [] } : {}) }
            : { posts: [], total: 0, channels: [], niches: [], tags: [], ...(shouldCreatives ? { creativeClusters: [] } : {}) },
        );
      }
      return NextResponse.json(await searchPosts(params, auth.userId, nicheCtx.nicheId));
    }
    return NextResponse.json(await searchPosts(params, auth.userId));
  } catch (error) {
    logger.error('GET /api/posts/search error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось найти публикации' }, { status: 500 });
  }
}
