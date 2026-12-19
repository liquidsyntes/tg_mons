import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockVerifyBearerToken = vi.hoisted(() => vi.fn());
const mockResolveRequestNiche = vi.hoisted(() => vi.fn());
const mockLoadPostsAnatomy = vi.hoisted(() => vi.fn());
const mockLoadMyChannelVoiceProfile = vi.hoisted(() => vi.fn());
const mockCallOpenRouter = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth', () => ({
  verifyBearerToken: mockVerifyBearerToken,
}));

vi.mock('@/lib/user-niches', () => ({
  resolveRequestNiche: mockResolveRequestNiche,
}));

vi.mock('@/lib/ai-operations/route', () => ({
  withAiOperation:
    (_kind: string, handler: (req: NextRequest) => Promise<Response>) =>
    (req: NextRequest) =>
      handler(req),
}));

vi.mock('@/lib/metrics/post-anatomy', () => ({
  loadPostsAnatomy: mockLoadPostsAnatomy,
}));

vi.mock('@/lib/my-channel-voice', () => ({
  loadMyChannelVoiceProfile: mockLoadMyChannelVoiceProfile,
  formatVoiceProfileForPrompt: () => 'Voice profile mock',
}));

vi.mock('@/lib/openrouter', () => ({
  callOpenRouter: mockCallOpenRouter,
  OPENROUTER_LONG_TIMEOUT_MS: 150_000,
}));

import { POST } from '../route';

describe('POST /api/ai/post-studio/draft', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: 7 });
    mockResolveRequestNiche.mockImplementation(async (_req: unknown, userId: number | null) => ({
      userId,
      nicheId: userId !== null ? 1 : null,
      niche: userId !== null ? { id: 1, userId, name: 'Основная ниша' } : null,
    }));
    mockLoadMyChannelVoiceProfile.mockResolvedValue({
      channelId: 2,
      channelTitle: 'Мой канал',
      username: 'mych',
      sampleSize: 12,
      windowDays: 60,
      medianLength: 450,
      optimalLengthLabel: 'Средние (301-1000 симв.)',
      questionOpeningShare: 40,
      listPostShare: 35,
      ctaEndingShare: 50,
      linkShare: 20,
      topPostExamples: [],
      toneGuidelines: ['Короткие абзацы'],
    });
  });

  it('rejects request with neither topic nor references with 400', async () => {
    const req = new NextRequest('http://localhost/api/ai/post-studio/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referencePostIds: [], topic: '' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('generates scratch draft without references and sanitizes U+2014', async () => {
    mockCallOpenRouter.mockResolvedValue(
      JSON.stringify({
        title: 'Разбор \u2014 идея',
        draftText: '<b>Хук \u2014 старт</b>\nОсновная мысль.',
        hooks: ['Хук 1 \u2014 вариант'],
        ctas: ['Напишите в комментариях'],
        alternatives: [{ angle: 'Кейс', title: 'Альт', draftText: 'Текст' }],
        channelVoiceNotes: ['Соответствует тону'],
        checklist: ['Проверить ссылки'],
      }),
    );

    const req = new NextRequest('http://localhost/api/ai/post-studio/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: 'Экономика в SaaS', targetFormat: 'media' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(mockLoadPostsAnatomy).not.toHaveBeenCalled();
    expect(mockCallOpenRouter).toHaveBeenCalledWith(expect.any(String), { timeoutMs: 150_000 });
    expect(data.result.title).toBe('Разбор - идея');
    expect(data.result.draftText).toBe('<b>Хук - старт</b>\nОсновная мысль.');
    expect(data.inspection.limit).toBe(1024);
    expect(data.inspection.fitsLimit).toBe(true);
  });

  it('loads reference anatomy when referencePostIds are passed', async () => {
    mockLoadPostsAnatomy.mockResolvedValue({
      status: 'ok',
      data: {
        posts: [
          {
            id: 15,
            channel: { id: 9, title: 'Конкурент' },
            text: 'Исходный текст поста',
            metrics: { views: 2000, err: 5.5, forwards: 12 },
            baseline: { status: 'ready', viewsMultiplier: 1.8 },
            textAnatomy: { utf16Length: 250 },
          },
        ],
        myChannelGuidance: null,
      },
    });
    mockCallOpenRouter.mockResolvedValue(
      JSON.stringify({
        title: 'Адаптация',
        draftText: 'Новый текст поста',
        hooks: ['Хук 1'],
        ctas: ['CTA 1'],
        alternatives: [],
        channelVoiceNotes: [],
        checklist: [],
      }),
    );

    const req = new NextRequest('http://localhost/api/ai/post-studio/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referencePostIds: [15] }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockLoadPostsAnatomy).toHaveBeenCalledWith([15], 7, expect.any(Date), 1);
    expect(mockLoadMyChannelVoiceProfile).toHaveBeenCalledWith(7, expect.any(Date), undefined, 1);
  });

  it('returns 400 when user has no active niche', async () => {
    mockResolveRequestNiche.mockResolvedValueOnce({ userId: 7, nicheId: null, niche: null });
    const req = new NextRequest('http://localhost/api/ai/post-studio/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: 'Тема без ниши' }),
    });
    expect((await POST(req)).status).toBe(400);
    expect(mockLoadMyChannelVoiceProfile).not.toHaveBeenCalled();
  });

  it('returns 500 when OpenRouter returns malformed JSON', async () => {
    mockCallOpenRouter.mockResolvedValue('not json');
    const req = new NextRequest('http://localhost/api/ai/post-studio/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: 'Тема' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(500);
  });

  it.each([2500, 2501, 6000, 6001, 8000])('passes the entire %i-character text, brief and context to the model', async length => {
    const draftText = 'a'.repeat(length - 6) + '\nФинал';
    const body = {
      draftText, brief: { topic: 'Тема', audience: 'Авторы' }, note: 'Секрет',
      proposal: 'Непринятый вариант', dialogue: [{ instruction: 'Ранее', summary: 'Резюме' }],
    };
    mockCallOpenRouter.mockResolvedValue(JSON.stringify({
      title: 'Заголовок', draftText: 'Текст', summary: 'Предложение', hooks: [], ctas: [],
      alternatives: [], channelVoiceNotes: ['Стиль'], checklist: [],
    }));
    const res = await POST(new NextRequest('http://localhost/api/ai/post-studio/draft', {
      method: 'POST', body: JSON.stringify(body),
    }));
    expect(res.status).toBe(200);
    const prompt = mockCallOpenRouter.mock.calls[0][0];
    for (const text of [draftText, 'Авторы', 'Непринятый вариант', 'Ранее', 'Резюме', 'Voice profile mock']) {
      expect(prompt).toContain(text);
    }
    expect(prompt).not.toContain('Секрет');
  });
});
