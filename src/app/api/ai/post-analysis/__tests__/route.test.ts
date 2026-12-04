vi.mock('@/lib/ai-operations/route', () => ({
  withAiOperation: (_kind: string, handler: unknown) => handler,
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  resolveNiche: vi.fn(),
  loadPostsAnatomy: vi.fn(),
  callOpenRouter: vi.fn(),
  saveAiReport: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.auth }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveNiche }));
vi.mock('@/lib/openrouter', () => ({ callOpenRouter: mocks.callOpenRouter, OPENROUTER_LONG_TIMEOUT_MS: 150_000 }));
vi.mock('@/lib/ai-reports', () => ({
  saveAiReport: mocks.saveAiReport,
  handleAiRouteError: (error: unknown) =>
    NextResponse.json(
      { error: error instanceof Error ? error.message : 'Внутренняя ошибка' },
      { status: 503 },
    ),
}));
vi.mock('@/lib/metrics/post-anatomy', async (original) => {
  const actual = await original<typeof import('@/lib/metrics/post-anatomy')>();
  return {
    ...actual,
    loadPostsAnatomy: mocks.loadPostsAnatomy,
  };
});

import { POST } from '../route';
import type { AnalyzedPostAnatomy } from '@/lib/types';

function makeAnalyzedPost(id: number, channelId: number, text: string | null): AnalyzedPostAnatomy {
  return {
    id,
    messageId: String(id * 10),
    publishedAt: '2026-11-20T10:00:00.000Z',
    contentType: 'text',
    isAd: false,
    deletedAt: null,
    hasImage: false,
    text,
    channel: { id: channelId, title: `Канал ${channelId}`, username: `ch${channelId}`, niche: 'tech', isMine: false },
    metrics: {
      views: 2400,
      er: 12.5,
      err: 4.2,
      reactions: 70,
      topReactions: [{ emoji: '🔥', count: 40 }],
      comments: 10,
      forwards: 20,
    },
    baseline: {
      status: 'ready',
      sampleSize: 10,
      evidence: {
        status: 'sufficient',
        source: `Канал ${channelId}`,
        sampleSize: 10,
        periodStart: '2026-10-21T10:00:00.000Z',
        periodEnd: '2026-11-19T10:00:00.000Z',
        reason: 'ok',
      },
      medianViews: 1200,
      viewsMultiplier: 2,
      viewsPercentile: 90,
      medianEr: 8,
      erDelta: 4.5,
      medianErr: 2.5,
      errDelta: 1.7,
      medianForwards: 5,
      forwardsMultiplier: 4,
      forwardRatePer1k: 8.33,
      medianForwardRatePer1k: 4.17,
      commentRatePer1k: 4.17,
    },
    textAnatomy: {
      charCount: text ? text.length : 0,
      utf16Length: text ? text.length : 0,
      bucket: 'short',
      bucketLabel: 'Короткие (1-300 симв.)',
      fitsMediaCaption1024: true,
      fitsTextMessage4096: true,
      paragraphsCount: text ? 2 : 0,
      avgParagraphLength: text ? Math.round(text.length / 2) : 0,
      signals: text ? ['question_hook'] : [],
    },
    ltvCurve: [],
    hourlyImpulse: [],
    hasHourlyImpulseData: false,
    myChannelFit: null,
    savedState: { isSaved: false, hasDraftText: false },
  };
}

function makeRequest(body: unknown) {
  return new NextRequest('http://localhost:4000/api/ai/post-analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/ai/post-analysis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.resolveNiche.mockImplementation(async (_req: unknown, userId: number | null) => ({
      userId,
      nicheId: userId !== null ? 1 : null,
      niche: userId !== null ? { id: 1, userId, name: 'Основная ниша' } : null,
    }));
  });

  it('rejects unauthenticated requests with 401', async () => {
    mocks.auth.mockResolvedValue({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });
    expect((await POST(makeRequest({ postIds: [1] }))).status).toBe(401);
  });

  it('returns 400 on invalid postIds or media-only posts without text', async () => {
    expect((await POST(makeRequest({ postIds: [] }))).status).toBe(400);

    mocks.loadPostsAnatomy.mockResolvedValueOnce({
      status: 'ok',
      data: { posts: [makeAnalyzedPost(10, 1, null)], myChannelGuidance: null },
    });
    const mediaRes = await POST(makeRequest({ postIds: [10] }));
    expect(mediaRes.status).toBe(400);
    expect(mocks.callOpenRouter).not.toHaveBeenCalled();
  });

  it('returns 403 when post access is denied or active niche is missing', async () => {
    mocks.resolveNiche.mockResolvedValueOnce({ userId: 7, nicheId: null, niche: null });
    expect((await POST(makeRequest({ postIds: [10] }))).status).toBe(403);
    expect(mocks.loadPostsAnatomy).not.toHaveBeenCalled();

    mocks.loadPostsAnatomy.mockResolvedValueOnce({ status: 'forbidden' });
    expect((await POST(makeRequest({ postIds: [10] }))).status).toBe(403);
    expect(mocks.loadPostsAnatomy).toHaveBeenCalledWith([10], 7, expect.any(Date), 1);
  });

  it('sanitizes U+2014 from AI output and does not auto-save to AiReport', async () => {
    mocks.loadPostsAnatomy.mockResolvedValueOnce({
      status: 'ok',
      data: {
        posts: [makeAnalyzedPost(10, 1, 'Почему это сработало? Разбор в посте.')],
        myChannelGuidance: null,
      },
    });
    mocks.callOpenRouter.mockResolvedValueOnce(
      JSON.stringify({
        verdict: 'Сильный заход \u2014 в 2x выше медианы',
        performanceSummary: 'Охват 2400 (2x к медиане)',
        postBreakdowns: [
          {
            postId: 10,
            hookMechanism: 'Прямой вопрос в первой строке',
            quote: 'Почему это сработало?',
            structureFlow: 'Вопрос -> тезисный разбор',
            triggers: ['Любопытство'],
            weaknesses: ['Нет явного CTA в финале'],
          },
        ],
        comparativeSynthesis: null,
        takeaways: [
          {
            referencePostId: 10,
            headline: 'Разбор механики зачина',
            format: 'Короткий пост 300-500 зн.',
            hook: 'Почему 80% постов пролистывают на первой секунде?',
            outline: '1. Тезис\n2. Пример\n3. Вопрос в конце',
          },
        ],
      }),
    );

    const res = await POST(makeRequest({ postIds: [10] }));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      analysis: { verdict: string };
      meta: { postIds: number[]; channelIds: number[] };
    };
    expect(json.analysis.verdict).toBe('Сильный заход - в 2x выше медианы');
    expect(json.analysis.verdict).not.toContain('\u2014');
    expect(json.meta.postIds).toEqual([10]);
    expect(json.meta.channelIds).toEqual([1]);
    expect(mocks.saveAiReport).not.toHaveBeenCalled();
  });

  it('validates multi-post comparativeSynthesis and rejects invalid JSON with 500', async () => {
    mocks.loadPostsAnatomy.mockResolvedValueOnce({
      status: 'ok',
      data: {
        posts: [
          makeAnalyzedPost(10, 1, 'Пост первый с текстом'),
          makeAnalyzedPost(20, 2, 'Пост второй с текстом'),
        ],
        myChannelGuidance: null,
      },
    });
    mocks.callOpenRouter.mockResolvedValueOnce('not-json');
    expect((await POST(makeRequest({ postIds: [10, 20] }))).status).toBe(500);

    mocks.loadPostsAnatomy.mockResolvedValueOnce({
      status: 'ok',
      data: {
        posts: [
          makeAnalyzedPost(10, 1, 'Пост первый с текстом'),
          makeAnalyzedPost(20, 2, 'Пост второй с текстом'),
        ],
        myChannelGuidance: null,
      },
    });
    mocks.callOpenRouter.mockResolvedValueOnce(
      JSON.stringify({
        verdict: 'Сравнение двух подходов',
        performanceSummary: 'Пост 20 дал больше пересылок',
        postBreakdowns: [
          {
            postId: 10,
            hookMechanism: 'Факт',
            quote: 'Пост первый',
            structureFlow: 'Абзац',
            triggers: ['Новизна'],
            weaknesses: [],
          },
          {
            postId: 20,
            hookMechanism: 'Контраст',
            quote: 'Пост второй',
            structureFlow: 'Список',
            triggers: ['Польза'],
            weaknesses: [],
          },
        ],
        comparativeSynthesis: {
          leaderPostId: 20,
          sharedPattern: 'Единый инфоповод',
          keyDifference: 'Четкий список выводов',
        },
        takeaways: [
          {
            referencePostId: 20,
            headline: 'Список с примером',
            format: 'Средний пост',
            hook: 'Что изменилось за неделю:',
            outline: '1. Контекст\n2. 3 шага',
          },
        ],
      }),
    );

    const okRes = await POST(makeRequest({ postIds: [10, 20] }));
    expect(okRes.status).toBe(200);
  });

  it('maps OpenRouter errors via handleAiRouteError', async () => {
    mocks.loadPostsAnatomy.mockResolvedValueOnce({
      status: 'ok',
      data: {
        posts: [makeAnalyzedPost(10, 1, 'Текст поста')],
        myChannelGuidance: null,
      },
    });
    mocks.callOpenRouter.mockRejectedValueOnce(new Error('OpenRouter unavailable'));
    expect((await POST(makeRequest({ postIds: [10] }))).status).toBe(503);
  });
});
