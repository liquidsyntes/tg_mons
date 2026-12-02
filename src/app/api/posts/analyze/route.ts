import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { loadPostsAnatomy, parseAnalyzePostIds } from '@/lib/metrics/post-anatomy';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Некорректное тело запроса' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Некорректные параметры запроса' }, { status: 400 });
  }

  const postIds = parseAnalyzePostIds((body as Record<string, unknown>).postIds);
  if (postIds === null) {
    return NextResponse.json(
      { error: 'Выберите от 1 до 5 публикаций для разбора' },
      { status: 400 },
    );
  }

  try {
    const result = await loadPostsAnatomy(postIds, auth.userId);
    if (result.status === 'not_found') {
      return NextResponse.json({ error: 'Одна или несколько публикаций не найдены' }, { status: 404 });
    }
    if (result.status === 'forbidden') {
      return NextResponse.json({ error: 'Нет доступа к каналу публикации' }, { status: 403 });
    }
    return NextResponse.json(result.data);
  } catch (error) {
    logger.error('POST /api/posts/analyze error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось проанализировать публикации' }, { status: 500 });
  }
}
