import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockVerifyBearerToken = vi.hoisted(() => vi.fn());
const mockResolveRequestNiche = vi.hoisted(() => vi.fn());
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

vi.mock('@/lib/my-channel-voice', () => ({
  loadMyChannelVoiceProfile: mockLoadMyChannelVoiceProfile,
  formatVoiceProfileForPrompt: () => 'Voice profile mock',
}));

vi.mock('@/lib/openrouter', () => ({
  callOpenRouter: mockCallOpenRouter,
  OPENROUTER_EDIT_TIMEOUT_MS: 120_000,
}));

import { POST } from '../route';

describe('POST /api/ai/post-studio/transform', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: 7 });
    mockResolveRequestNiche.mockImplementation(async (_req: unknown, userId: number | null) => ({
      userId,
      nicheId: userId !== null ? 1 : null,
      niche: userId !== null ? { id: 1, userId, name: 'Основная ниша' } : null,
    }));
    mockLoadMyChannelVoiceProfile.mockResolvedValue(null);
  });

  it('validates action and draftText', async () => {
    const reqBadAction = new NextRequest('http://localhost/api/ai/post-studio/transform', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unknown', draftText: 'abc' }),
    });
    expect((await POST(reqBadAction)).status).toBe(400);

    const reqEmpty = new NextRequest('http://localhost/api/ai/post-studio/transform', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'shorten', draftText: '   ' }),
    });
    expect((await POST(reqEmpty)).status).toBe(400);
  });

  it('transforms draftText, preserves Telegram HTML inspection and strips U+2014', async () => {
    mockCallOpenRouter.mockResolvedValue(
      JSON.stringify({
        action: 'punch_hook',
        draftText: '<b>Сильный заход \u2014 сразу к делу</b>\nКороткое тело.',
        summary: 'Усилен первый экран \u2014 добавлена конкретика.',
        hooks: ['Вариант зачина 1'],
        ctas: ['Вариант CTA 1'],
      }),
    );

    const req = new NextRequest('http://localhost/api/ai/post-studio/transform', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'punch_hook',
        draftText: 'Старый текст черновика.',
        targetFormat: 'text',
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.action).toBe('punch_hook');
    expect(data.result.draftText).toBe('<b>Сильный заход - сразу к делу</b>\nКороткое тело.');
    expect(data.result.summary).toBe('Усилен первый экран - добавлена конкретика.');
    expect(data.inspection.limit).toBe(4096);
    expect(data.inspection.isValidHtml).toBe(true);
    expect(mockLoadMyChannelVoiceProfile).toHaveBeenCalledWith(7, expect.any(Date), undefined, 1);
  });

  it('returns 400 when user has no active niche', async () => {
    mockResolveRequestNiche.mockResolvedValueOnce({ userId: 7, nicheId: null, niche: null });
    const req = new NextRequest('http://localhost/api/ai/post-studio/transform', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'shorten', draftText: 'Исходник' }),
    });
    expect((await POST(req)).status).toBe(400);
    expect(mockLoadMyChannelVoiceProfile).not.toHaveBeenCalled();
  });

  it('returns 500 when AI output has missing draftText', async () => {
    mockCallOpenRouter.mockResolvedValue(
      JSON.stringify({
        action: 'shorten',
        draftText: '',
        summary: 'Пусто',
        hooks: [],
        ctas: [],
      }),
    );
    const req = new NextRequest('http://localhost/api/ai/post-studio/transform', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'shorten', draftText: 'Исходник' }),
    });
    expect((await POST(req)).status).toBe(500);
  });

  it.each([2500, 2501, 6000, 6001, 8000])('passes the entire %i-character text, brief and context to the model', async length => {
    const draftText = 'a'.repeat(length - 6) + '\nФинал';
    const body = {
      draftText, brief: { topic: 'Тема', audience: 'Авторы' }, note: 'Секрет',
      proposal: 'Непринятый вариант', dialogue: [{ instruction: 'Ранее', summary: 'Резюме' }],
      instruction: 'Исправь ошибки',
    };
    mockCallOpenRouter.mockResolvedValue(JSON.stringify({
      title: 'Заголовок', draftText: 'Текст', summary: 'Предложение', hooks: [], ctas: [],
      alternatives: [], channelVoiceNotes: ['Стиль'], checklist: [],
    }));
    const res = await POST(new NextRequest('http://localhost/api/ai/post-studio/transform', {
      method: 'POST', body: JSON.stringify(body),
    }));
    expect(res.status).toBe(200);
    const prompt = mockCallOpenRouter.mock.calls[0][0];
    for (const text of [draftText, 'Авторы', 'Непринятый вариант', 'Ранее', 'Резюме', 'Voice profile mock']) {
      expect(prompt).toContain(text);
    }
    expect(prompt).not.toContain('Секрет');
  });

  it('returns advice without inspection or a replacement and rejects a mixed reply', async () => {
    const result = { kind: 'advice', summary: 'Нужна ссылка на источник', channelVoiceNotes: [] };
    const ask = () => POST(new NextRequest('http://localhost/api/ai/post-studio/transform', {
      method: 'POST', body: JSON.stringify({ mode: 'advice', instruction: 'Проверь аргументы', draftText: 'Основа' }),
    }));
    mockCallOpenRouter.mockResolvedValueOnce(JSON.stringify(result))
      .mockResolvedValueOnce(JSON.stringify({ ...result, draftText: 'Подмена' }));
    expect(await (await ask()).json()).toEqual({ result });
    expect((await ask()).status).toBe(500);
  });

  it.each(['shorten', 'punch_hook', 'adapt_voice', 'add_cta', 'structure_bullets'])('preserves %s with optional instructions', async action => {
    mockCallOpenRouter.mockResolvedValue(JSON.stringify({ action, draftText: 'Текст', summary: 'Правка', hooks: [], ctas: [] }));
    const res = await POST(new NextRequest('http://localhost/api/ai/post-studio/transform', {
      method: 'POST', body: JSON.stringify({ action, draftText: 'Основа', instruction: 'Без клише' }),
    }));
    expect((await res.json()).result.action).toBe(action);
    expect(mockCallOpenRouter.mock.calls[0][0]).toContain('Без клише');
  });

  function fragment(reply: unknown) {
    mockCallOpenRouter.mockResolvedValueOnce(JSON.stringify(reply));
    return POST(new NextRequest('http://localhost/api/ai/post-studio/transform', {
      method: 'POST', body: JSON.stringify({
        draftText: 'Да <b>Да</b>!', selection: { start: 6, end: 8 }, mode: 'fragment',
        instruction: 'Замени', targetFormat: 'media', proposal: 'Ранее',
      }),
    }));
  }

  it('requests only a replacement and inspects the complete candidate', async () => {
    const response = await fragment({ replacement: 'Нет', summary: 'Замена' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      result: { replacement: 'Нет', summary: 'Замена' },
      inspection: expect.objectContaining({ visibleLength: 7, limit: 1024, isValidHtml: true }),
    });
    const prompt = mockCallOpenRouter.mock.calls[0][0];
    expect(prompt).toContain('"before":"Да <b>","selected":"Да","after":"</b>!","previousReplacement":"Ранее"');
    expect(prompt).not.toContain('"draftText"');
  });

  it.each([{ draftText: 'Весь пост' }, { replacement: '' }, { replacement: '</b>Нет<b>' },
    { replacement: 'я'.repeat(1021) }, { replacement: 'Нет', summary: '' }])('rejects broken model output %#', async reply => {
    expect((await fragment({ summary: 'Ответ', ...reply })).status).toBe(502);
  });
});
