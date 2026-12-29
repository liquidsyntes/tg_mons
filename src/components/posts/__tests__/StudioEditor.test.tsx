/** @vitest-environment jsdom */
import React from 'react';
import type { StudioSessionState } from '../PostSelectionContext';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBackups } from '@/lib/studio-backup';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockAiRequest = vi.hoisted(() => vi.fn());
const mockDownloadMarkdown = vi.hoisted(() => vi.fn());
const mockCloseStudio = vi.hoisted(() => vi.fn());
const mockSelectionState = vi.hoisted(() => ({
  studioSession: null as StudioSessionState | null,
  selectedPosts: [] as Array<{
    id: number;
    channelId: number;
    channelTitle: string;
    publishedAt: string;
    excerpt: string;
  }>,
}));

vi.mock('@/lib/ai-request', () => ({
  aiRequest: mockAiRequest,
}));

vi.mock('@/lib/ai-markdown', () => ({
  downloadMarkdown: mockDownloadMarkdown,
}));

vi.mock('@/components/help/HelpPopover', () => ({
  HelpPopover: () => null,
}));

vi.mock('../PostSelectionContext', () => ({
  usePostSelection: () => ({
    studioSession: mockSelectionState.studioSession,
    closeStudio: mockCloseStudio,
    selectedPosts: mockSelectionState.selectedPosts,
  }),
}));

import { StudioEditor } from '../StudioEditor';

describe('StudioEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSelectionState.selectedPosts = [];
    mockSelectionState.studioSession = null;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('debounces edits, serializes writes and never acknowledges newer input with an old response', async () => {
    vi.useFakeTimers();
    const scope = { userId: 5, nicheId: 8 };
    const pending = Promise.withResolvers<Response>();
    const item = { ...scope, id: 42, revision: 1, draftText: 'AB', references: [] };
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({})).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(Response.json({ draft: { ...item, revision: 2, draftText: 'ABC' } }));
    vi.stubGlobal('fetch', fetcher);
    render(<StudioEditor session={{ scope }} personal onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={vi.fn()} />);
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await advance(2100);
    const change = (value: string) => fireEvent.change(screen.getByLabelText('Текст черновика Telegram'), { target: { value } });
    change('A');
    await advance(1500);
    change('AB');
    await advance(1999);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(readBackups(scope, null)[0].backup.fields.draftText).toBe('AB');
    expect(readBackups({ ...scope, userId: 6 }, null)).toEqual([]);
    expect(readBackups({ ...scope, nicheId: 9 }, null)).toEqual([]);
    await advance(1);
    expect(fetcher.mock.calls[1][1].headers.get('X-Niche-Id')).toBe('8');
    change('ABC');
    await advance(1200);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () => pending.resolve(Response.json({ draft: item })));
    expect(screen.queryByText('Сохранено')).toBeNull();
    expect(readBackups(scope, 42)[0].backup.fields.draftText).toBe('ABC');
    await advance(800);
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({
      draftText: 'ABC', expectedRevision: 1, versionReason: 'autosave',
    });
    expect(readBackups(scope, 42)).toEqual([]);
    expect(screen.getByText('Сохранено')).toBeDefined();
    expect(mockAiRequest).not.toHaveBeenCalled();
  });

  it('reuses the creation key after a lost response and retains text on 403 and quota failure', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({})).mockRejectedValueOnce(new TypeError())
      .mockResolvedValueOnce(Response.json({ error: 'Нет доступа' }, { status: 403 }));
    vi.stubGlobal('fetch', fetcher);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota'); });
    render(<StudioEditor session={{ scope: { userId: 1, nicheId: 2 } }} personal
      onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Текст черновика Telegram'), { target: { value: 'Ввод' } });
    expect(screen.getByText(/Локальная копия недоступна/)).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    fireEvent(window, new Event('online'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    const key = (i: number) => JSON.parse(fetcher.mock.calls[i][1].body).creationKey;
    expect(key(1)).toBeTruthy();
    expect(key(2)).toBe(key(1));
    expect(screen.getByDisplayValue('Ввод')).toBeDefined();
    expect(screen.getByText('Нет доступа')).toBeDefined();
    expect(screen.queryByText('Сохранено')).toBeNull();
  });

  it('previews generation without applying it, checks media limits and saves only manual input', async () => {
    mockSelectionState.studioSession = {
      referencePostIds: [],
      initialTopic: 'Как сократить CAC в B2B Telegram',
    };

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/posts/drafts' && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          json: async () => ({
            recommendations: {
              slots: [{ dateTime: '2026-12-03T15:00:00.000Z', label: 'Чт, 18:00', isFallback: false }],
              formatGuidance: null,
            },
            voiceProfile: {
              channelId: 2,
              channelTitle: 'Мой канал B2B',
              username: 'myb2b',
              sampleSize: 18,
              windowDays: 60,
              medianLength: 520,
              optimalLengthLabel: 'Средние (301-1000 симв.)',
              questionOpeningShare: 45,
              listPostShare: 50,
              ctaEndingShare: 30,
              linkShare: 20,
              topPostExamples: [],
              toneGuidelines: ['Короткие абзацы и 1 четкий вывод'],
            },
          }),
        };
      }
      if (url === '/api/posts/drafts' && init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            draft: {
              id: 88,
              userId: 1,
              targetChannelId: 2,
              targetChannelTitle: 'Мой канал B2B',
              targetChannelUsername: 'myb2b',
              title: 'Снижаем CAC',
              draftText: 'Новый хук\n\nОсновная часть <b>поста</b> <a href="javascript:alert(1)">ссылка</a>',
              status: 'ready',
              plannedFor: null,
              note: null,
              targetFormat: 'media',
              variants: null,
              sourceAnalysisId: null,
              publishedPostId: null,
              publicationLinkedAt: null,
              createdAt: '2026-12-02T12:00:00.000Z',
              updatedAt: '2026-12-02T12:00:00.000Z',
              references: [],
            },
          }),
        };
      }
      return { ok: false, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    mockAiRequest.mockResolvedValue({
      ok: true,
      json: async () => ({
        result: {
          title: 'Снижаем CAC в Telegram',
          draftText: 'Первый абзац\n\nОсновная часть <b>поста</b>',
          hooks: ['Новый сильный хук в одну строку'],
          ctas: ['Напишите в комментариях ваш кейс'],
          alternatives: [],
          channelVoiceNotes: ['В тоне канала'],
          checklist: ['Проверить цифры'],
        },
      }),
    });

    const savedEvents: unknown[] = [];
    const listener = (e: Event) => savedEvents.push((e as CustomEvent).detail);
    window.addEventListener('tgmon:draft-saved', listener);

    try {
      render(<StudioEditor session={mockSelectionState.studioSession} personal onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={mockCloseStudio} />);

      expect(await screen.findByText(/Профиль голоса «Мой канал B2B»/)).toBeDefined();
      expect(screen.getByText('С нуля (без референса)')).toBeDefined();

      // Switch to media limit 1024
      fireEvent.click(screen.getByRole('button', { name: 'С медиа · 1024' }));
      expect(screen.getByText('0 / 1024')).toBeDefined();

      fireEvent.click(screen.getByText('Инструменты'));
      fireEvent.click(screen.getByRole('button', { name: 'Сгенерировать черновик AI' }));
      await waitFor(() =>
        expect(mockAiRequest).toHaveBeenCalledWith(
          '/api/ai/post-studio/draft',
          expect.objectContaining({ method: 'POST' }), expect.any(Map),
        ),
      );

      expect(await screen.findByText('Новый сильный хук в одну строку')).toBeDefined();

      expect(screen.getByText(/Стиль · В тоне канала/)).toBeDefined();
      const textarea = screen.getByLabelText('Текст черновика Telegram') as HTMLTextAreaElement;
      expect(textarea.value).toBe('');
      expect(screen.queryByDisplayValue('Снижаем CAC в Telegram')).toBeNull();

      fireEvent.click(screen.getByText('Отклонить'));
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(mockAiRequest).toHaveBeenCalledOnce();

      // Inject unsafe link to test AST safety warning in Preview
      fireEvent.change(textarea, {
        target: {
          value: '<b>Жирный</b> <a href="javascript:alert(1)">плохая</a> <a href="https://t.me/ok">ок</a>',
        },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Превью Telegram' }));
      const preview = await screen.findByLabelText('Превью текста Telegram');
      expect(preview.querySelector('a[href="https://t.me/ok"]')).not.toBeNull();
      expect(preview.querySelector('a[href^="javascript:"]')).toBeNull();
      expect(screen.getByText(/Предупреждения разметки Telegram HTML/)).toBeDefined();

      // Save draft
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
      await waitFor(() =>
        expect(screen.getByText('Черновик сохранён в контент-план')).toBeDefined(),
      );
      expect(savedEvents).toHaveLength(1);
      const saved = JSON.parse(fetchMock.mock.calls.at(-1)?.[1].body);
      expect(saved.versionReason).toBe('manual');
      expect(JSON.stringify(saved)).not.toContain('Новый сильный хук');
    } finally {
      window.removeEventListener('tgmon:draft-saved', listener);
    }
  });

  it('keeps two refinements and advice separate from live input and clears the session', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})));
    const scope = { userId: 7, nicheId: 2 };
    render(<StudioEditor session={{ scope, initialTopic: 'Тема' }} personal onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={vi.fn()} />);
    const text = screen.getByLabelText('Текст черновика Telegram');
    fireEvent.change(text, { target: { value: 'Основа' } });
    fireEvent.change(screen.getByLabelText('Заметка для себя'), { target: { value: 'Личная заметка' } });
    const ask = async (instruction: string, summary: string, draftText?: string) => {
      const result = draftText ? { draftText, summary, hooks: [], ctas: [] } : { kind: 'advice', summary, channelVoiceNotes: [] };
      mockAiRequest.mockResolvedValueOnce(Response.json({ result }));
      fireEvent.change(screen.getByLabelText(/Задание редактору|Уточнение к предложению/), { target: { value: instruction } });
      fireEvent.click(screen.getByText(/^(Предложить текст|Уточнить предложение|Получить совет)$/));
      await screen.findByText(summary);
      const init = mockAiRequest.mock.calls.at(-1)?.[1];
      expect(init.headers.get('X-Studio-User')).toBe('7');
      expect(init.headers.get('X-Niche-Id')).toBe('2');
      expect(init.body).not.toContain('Личная заметка');
      return JSON.parse(init.body);
    };
    expect(await ask('Перепиши', 'Итог 1', 'Вариант 1')).toEqual({
      draftText: 'Основа', brief: { topic: 'Тема' }, instruction: 'Перепиши', targetFormat: 'text', dialogue: [], mode: 'edit',
    });
    fireEvent.change(text, { target: { value: 'Новая основа' } });
    expect(await ask('Короче', 'Итог 2', 'Вариант 2')).toMatchObject({ draftText: 'Новая основа', proposal: 'Вариант 1' });
    expect(await ask('Проще', 'Итог 3', 'Вариант 3')).toMatchObject({
      proposal: 'Вариант 2', dialogue: [{ instruction: 'Перепиши', summary: 'Итог 1' }, { instruction: 'Короче', summary: 'Итог 2' }],
    });
    fireEvent.click(screen.getByText('Инструменты'));
    fireEvent.click(screen.getByText('Разобрать аргументы'));
    expect(mockAiRequest).toHaveBeenCalledTimes(3);
    expect(await ask('Проверь', 'Совет')).toMatchObject({ mode: 'advice', proposal: 'Вариант 3' });
    expect(screen.getAllByLabelText('Превью текста Telegram').at(-1)?.textContent).toBe('Вариант 3');
    expect(screen.getByDisplayValue('Новая основа')).toBeDefined();
    expect(JSON.stringify(readBackups(scope, null))).not.toContain('Итог');
    fireEvent.click(screen.getByText('Очистить диалог'));
    expect(screen.queryByText('Вариант 3')).toBeNull();
    expect(await ask('Начни заново', 'С чистого листа', 'Ответ')).toMatchObject({ dialogue: [] });
    expect(mockAiRequest.mock.calls.at(-1)?.[1].body).not.toContain('proposal');
  });

  it('discards dialogue on a user switch and cross-tab logout', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => Response.json({})));
    const editor = (userId: number) => <StudioEditor session={{ scope: { userId, nicheId: 8 } }} personal
      onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={vi.fn()} />;
    const { rerender } = render(editor(1));
    fireEvent.change(screen.getByLabelText('Задание редактору'), { target: { value: 'Частный вопрос' } });
    rerender(editor(2));
    expect(screen.queryByDisplayValue('Частный вопрос')).toBeNull();
    fireEvent(window, new StorageEvent('storage', { key: 'tgmon:studio:logout' }));
    expect(screen.queryByLabelText('Задание редактору')).toBeNull();
    expect(mockAiRequest).not.toHaveBeenCalled();
  });

  it.each([429, 500, 504])('keeps input on %i, retries explicitly and ignores late replies after niche change', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})));
    const pending = Promise.withResolvers<Response>();
    mockAiRequest.mockResolvedValueOnce(Response.json({ error: 'Отказ редактора' }, { status })).mockReturnValueOnce(pending.promise);
    render(<StudioEditor session={{ initialDraftText: 'Основа', scope: { userId: 1, nicheId: 8 } }} personal
      onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={vi.fn()} />);
    fireEvent.click(screen.getByText('Инструменты'));
    fireEvent.click(screen.getByText('Сократить'));
    await screen.findByText('Отказ редактора');
    expect(mockAiRequest).toHaveBeenCalledOnce();
    expect(screen.getByDisplayValue('Основа')).toBeDefined();
    fireEvent.click(screen.getByText('Повторить прежний запрос'));
    expect(mockAiRequest.mock.calls[1][1].body).toBe(mockAiRequest.mock.calls[0][1].body);
    fireEvent(window, new CustomEvent('tgmon:niche-changed', { detail: 9 }));
    expect(mockAiRequest.mock.calls[1][1].signal.aborted).toBe(true);
    await act(async () => pending.resolve(Response.json({ result: { draftText: 'Запоздалый ответ', hooks: [], ctas: [] } })));
    expect(screen.queryByText('Запоздалый ответ')).toBeNull();
  });

  const scope = { userId: 7, nicheId: 2 };
  const original = {
    ...scope, id: 15, revision: 3, title: 'Мой заголовок', draftText: 'Начало\n\nТекст', brief: {},
    variants: { hooks: ['Вступление'], ctas: ['Финал'], alternatives: [
      { title: 'Другой заголовок', angle: 'Подход', draftText: 'Альтернатива' },
    ] },
    references: [], status: 'published', publishedPostId: 32, publicationLinkedAt: '2026-01-01',
    plannedFor: null, note: null, targetFormat: 'text', sourceAnalysisId: null, createdAt: '', updatedAt: '',
    targetChannelId: null, targetChannelTitle: null, targetChannelUsername: null,
  } satisfies NonNullable<StudioSessionState['draft']>;

  function openEditor(session: StudioSessionState = { scope, draft: original, serverDraft: original }) {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ drafts: [] }));
    vi.stubGlobal('fetch', fetcher);
    const view = render(<StudioEditor session={session} personal
      onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={vi.fn()} />);
    return { ...view, fetcher, text: screen.getByLabelText<HTMLTextAreaElement>('Текст черновика Telegram') };
  }

  function select(text: HTMLTextAreaElement, start: number, end: number) {
    text.focus();
    text.setSelectionRange(start, end);
    fireEvent.select(text);
  }

  it('keeps the second occurrence across focus changes, refinement and confirmed save', async () => {
    const source = '  Да\n<b>Да</b> \n';
    const draft = { ...original, draftText: source };
    const { text, fetcher } = openEditor({ scope, draft, serverDraft: draft });
    select(text, 8, 10);
    fireEvent.click(screen.getByText('Своя инструкция'));
    const task = screen.getByLabelText('Инструкция для фрагмента');
    fireEvent.change(task, { target: { value: 'Поменяй ответ' } });
    mockAiRequest.mockResolvedValueOnce(Response.json({ result: { replacement: 'Нет', summary: 'Заменил' } }));
    fireEvent.click(screen.getByText('Предложить замену'));
    await screen.findByText('Принять');
    const request = { mode: 'fragment', draftText: source, selection: { start: 8, end: 10 } };
    expect(JSON.parse(mockAiRequest.mock.calls[0][1].body)).toMatchObject({ ...request, instruction: 'Поменяй ответ' });
    expect(text.value).toBe(source);
    fireEvent.change(screen.getByLabelText('Уточнение к фрагменту'), { target: { value: 'Мягче' } });
    mockAiRequest.mockResolvedValueOnce(Response.json({ result: { replacement: 'Пожалуй', summary: 'Смягчил' } }));
    fireEvent.click(screen.getByText('Уточнить предложение'));
    await screen.findByText('Смягчил');
    expect(JSON.parse(mockAiRequest.mock.calls[1][1].body)).toMatchObject({ ...request, proposal: 'Нет' });
    const draftText = '  Да\n<b>Пожалуй</b> \n';
    fetcher.mockResolvedValueOnce(Response.json({ draft: { ...draft, draftText, revision: 4 } }));
    fireEvent.click(screen.getByText('Принять'));
    await waitFor(() => expect(text.value).toBe(draftText));
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ draftText, expectedRevision: 3, versionReason: 'ai_edit' });
  });

  it('explains split markup and never falls back to the whole post on collapse', () => {
    const { text } = openEditor({ scope, initialDraftText: '<b>Пример</b>' });
    select(text, 1, 4);
    expect(screen.getByText(/Измените выделение/)).toBeTruthy();
    expect(screen.queryByText('Переписать')).toBeNull();
    select(text, 3, 6);
    expect(screen.getByText('Переписать')).toBeTruthy();
    select(text, 3, 3);
    expect(screen.queryByText('Переписать')).toBeNull();
    expect(mockAiRequest).not.toHaveBeenCalled();
  });

  it('does not rebase late fragment replies or change the text on rejection', async () => {
    const { text } = openEditor();
    const pending = Promise.withResolvers<Response>();
    mockAiRequest.mockReturnValueOnce(pending.promise);
    select(text, 0, 6);
    fireEvent.click(screen.getByText('Исправить'));
    fireEvent.change(text, { target: { value: 'Авторская правка' } });
    await act(async () => pending.resolve(Response.json({ result: { replacement: 'Вступление', summary: 'Готово' } })));
    expect(screen.getByText(/Выделите фрагмент заново/)).toBeTruthy();
    expect(screen.getByText<HTMLButtonElement>('Принять').disabled).toBe(true);
    expect(screen.queryByText('Повторить на текущем тексте')).toBeNull();
    fireEvent.click(screen.getByText('Отклонить'));
    expect(text.value).toBe('Авторская правка');
    expect(mockAiRequest).toHaveBeenCalledOnce();
  });

  function requestEdit() {
    const pending = Promise.withResolvers<Response>();
    mockAiRequest.mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByText('Инструменты'));
    fireEvent.click(screen.getByText('Сократить'));
    return async (draftText = 'Кратко') => act(async () => pending.resolve(Response.json({
      result: { action: 'shorten', draftText, summary: 'Сокращено', hooks: [], ctas: [] },
    })));
  }

  it('accepts once after the first autosave during AI work, using its ID and revision', async () => {
    vi.useFakeTimers();
    const { fetcher, text } = openEditor({ scope, initialDraftText: 'До' });
    const complete = requestEdit();
    const saved = { ...original, draftText: 'До', revision: 1, title: null, variants: null, status: 'idea' };
    fetcher.mockResolvedValueOnce(Response.json({ draft: saved }));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    await complete();
    expect(text.value).toBe('До');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ draftText: 'До', versionReason: 'autosave' });
    const patch = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(patch.promise);
    const accept = screen.getByText('Принять');
    fireEvent.click(accept);
    fireEvent.click(accept);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(text.value).toBe('До');
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[2][0]).toBe('/api/posts/drafts/15');
    const payload = JSON.parse(fetcher.mock.calls[2][1].body);
    expect(payload).toMatchObject({ draftText: 'Кратко', expectedRevision: 1, versionReason: 'ai_edit' });
    await act(async () => patch.resolve(Response.json({ draft: { ...saved, ...payload, revision: 2 } })));
    expect(text.value).toBe('Кратко');
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(screen.queryByText('Принять')).toBeNull();
  });

  it('flushes uncommitted input before generation acceptance and persists the chosen title and variants', async () => {
    const { text, fetcher } = openEditor({ scope, initialTopic: 'Тема' });
    fireEvent.change(text, { target: { value: 'Первая строка' } });
    mockAiRequest.mockResolvedValueOnce(Response.json({ result: {
      ...original.variants, title: 'AI', draftText: 'Новый', checklist: [], channelVoiceNotes: [],
    } }));
    fireEvent.click(screen.getByText('Инструменты'));
    fireEvent.click(screen.getByText('Сгенерировать черновик AI'));
    fireEvent.click(await screen.findByText('Сравнить альтернативу'));
    expect(text.value).toBe('Первая строка');
    expect(screen.queryByDisplayValue('Другой заголовок')).toBeNull();
    const saved = { ...original, revision: 1, status: 'idea', title: null, brief: { topic: 'Тема' }, draftText: text.value };
    fetcher.mockResolvedValueOnce(Response.json({ draft: saved }))
      .mockResolvedValueOnce(Response.json({ draft: { ...saved, revision: 2, ...original.variants.alternatives[0] } }));
    fireEvent.click(screen.getByText('Принять'));
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Рабочий заголовок карточки').value).toBe('Другой заголовок'));
    expect(text.value).toBe('Альтернатива');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ draftText: 'Первая строка', variants: null });
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toMatchObject({
      title: 'Другой заголовок', versionReason: 'ai_generation', expectedRevision: 1, variants: original.variants,
    });
  });

  it('blocks stale edits and retries only on the current basis, then rejects without writing', async () => {
    const { fetcher, text } = openEditor();
    const complete = requestEdit();
    fireEvent.change(text, { target: { value: 'Вручную' } });
    await complete();
    expect(screen.getByText(/Предложение устарело/)).toBeDefined();
    fireEvent.click(screen.getByText('Принять'));
    expect(text.value).toBe('Вручную');
    mockAiRequest.mockResolvedValueOnce(Response.json({ result: {
      action: 'shorten', draftText: 'Повтор', hooks: [], ctas: [], summary: 'Повторено',
    } }));
    fireEvent.click(screen.getByText('Повторить на текущем тексте'));
    await screen.findByText('Повторено');
    const retry = JSON.parse(mockAiRequest.mock.calls[1][1].body);
    expect(retry).toMatchObject({ action: 'shorten', draftText: 'Вручную' });
    expect(retry.proposal).toBeUndefined();
    fireEvent.click(screen.getByText('Отклонить'));
    expect(mockAiRequest).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(screen.queryByText('Предложено')).toBeNull();
    expect(text.value).toBe('Вручную');
  });

  it('keeps the source after a lost write or 409 and copies the proposal as an unlinked idea', async () => {
    const { fetcher, text } = openEditor();
    fireEvent.click(screen.getByText('Вступление'));
    fireEvent.click(screen.getByText('Финал'));
    const candidate = 'Вступление\n\nТекст\n\nФинал';
    expect(screen.getAllByLabelText('Превью текста Telegram').at(-1)?.textContent).toBe(candidate);
    expect(fetcher).toHaveBeenCalledOnce();
    fetcher.mockRejectedValueOnce(new TypeError())
      .mockResolvedValueOnce(Response.json({ draft: { ...original, revision: 4, draftText: candidate, variants: {} } }))
      .mockResolvedValueOnce(Response.json({ draft: { ...original, revision: 4, draftText: 'Другая вкладка' } }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ draft: {
        ...original, id: 20, status: 'idea', revision: 1, draftText: candidate, publishedPostId: null, publicationLinkedAt: null,
      } }));
    fireEvent.click(screen.getByText('Принять'));
    await screen.findByText(/Нет связи/);
    expect(text.value).toBe(original.draftText);
    fireEvent.click(screen.getByText('Принять'));
    await screen.findByText('Некорректный ответ при сохранении');
    expect(text.value).toBe(original.draftText);
    fireEvent.click(screen.getByText('Принять'));
    await screen.findByText('Конфликт редакций');
    expect(screen.getByText('Принять').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByText('Сохранить как отдельный черновик'));
    await screen.findByText('Копия добавлена в раздел «Идеи».');
    const copy = JSON.parse(fetcher.mock.calls[4][1].body);
    expect(copy).toMatchObject({ status: 'idea', draftText: candidate, creationKey: expect.any(String) });
    expect(copy).not.toHaveProperty('publishedPostId');
    expect(copy).not.toHaveProperty('plannedFor');
    expect(text.value).toBe(original.draftText);
    expect(mockAiRequest).not.toHaveBeenCalled();
  });

  it('rejects empty and oversized AI replies without changing the editor', async () => {
    const { fetcher, text } = openEditor();
    await requestEdit()('');
    expect(screen.getByText(/Некорректный ответ редактора/)).toBeDefined();
    await requestEdit()('B'.repeat(8001));
    expect(screen.getByText(/превышает лимит хранения/)).toBeDefined();
    expect(text.value).toBe(original.draftText);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('distinguishes a Telegram overflow from storage when appending an ending', async () => {
    const draft = { ...original, draftText: 'A'.repeat(7999) };
    const next = openEditor({ scope, draft, serverDraft: draft });
    await requestEdit()('B'.repeat(4097));
    expect(screen.getByText(/4097 .*Для отправки сократите/)).toBeDefined();
    expect(screen.getByText('Принять').hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByText('Отклонить'));
    fireEvent.click(screen.getByText('Финал'));
    expect(screen.getByText(/Лимит хранения превышен/)).toBeDefined();
    expect(screen.getByText('Принять').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Сохранить как отдельный черновик').hasAttribute('disabled')).toBe(true);
    expect(next.text.value).toBe(draft.draftText);
    expect(next.fetcher).toHaveBeenCalledOnce();
  });

  it('discards a pending edit on card switch even when the texts match', async () => {
    const { rerender } = openEditor();
    const complete = requestEdit();
    rerender(<StudioEditor session={{ scope, draft: { ...original, id: 16 } }} personal
      onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={vi.fn()} />);
    await complete();
    expect(screen.queryByText('Предложено')).toBeNull();
    expect(mockAiRequest.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('opens the saved brief and keeps edits on conflict using the last successful revision', async () => {
    const draft = {
      id: 4, revision: 2, brief: { topic: 'Тема', angle: 'Кейс', goal: 'Цель' }, userId: 1,
      targetChannelId: null, targetChannelTitle: null, targetChannelUsername: null,
      title: null, draftText: 'Текст', status: 'idea', plannedFor: null, note: null,
      targetFormat: 'text', variants: null, sourceAnalysisId: null, publishedPostId: null,
      publicationLinkedAt: null, createdAt: '', updatedAt: '', references: [],
    } satisfies NonNullable<StudioSessionState['draft']>;
    mockSelectionState.studioSession = { draft };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ draft: { ...draft, revision: 3 } }))
      .mockResolvedValueOnce(Response.json({ draft: { ...draft, revision: 4, draftText: 'Другой текст' } }, { status: 409 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<StudioEditor session={mockSelectionState.studioSession} personal onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={mockCloseStudio} />);
    expect(screen.getByDisplayValue('Тема')).toBeDefined();
    fireEvent.change(screen.getByLabelText('Аудитория'), { target: { value: 'Авторы' } });
    fireEvent.change(screen.getByLabelText('Факты'), { target: { value: 'Проверено' } });
    fireEvent.change(screen.getByDisplayValue('Кейс'), { target: { value: 'Интервью' } });
    const save = screen.getByRole('button', { name: 'Сохранить изменения' });
    fireEvent.click(save);
    await screen.findByText('Черновик сохранён в контент-план');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      expectedRevision: 2, brief: { topic: 'Тема', angle: 'Интервью', goal: 'Цель', audience: 'Авторы', requiredFacts: 'Проверено' },
    });
    fireEvent.change(screen.getByLabelText('Текст черновика Telegram'), { target: { value: 'Свой текст' } });
    fireEvent.click(save);
    await screen.findByText('Конфликт редакций');
    expect(screen.getByText('На сервере')).toBeDefined();
    expect(screen.getByText('Мой вариант')).toBeDefined();
    expect(save.hasAttribute('disabled')).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toMatchObject({ expectedRevision: 3 });
    expect(screen.getByDisplayValue('Свой текст')).toBeDefined();
    expect(screen.getByDisplayValue('Интервью')).toBeDefined();
    expect(mockCloseStudio).not.toHaveBeenCalled();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByText('Открыть серверную версию'));
    expect(screen.getByDisplayValue('Свой текст')).toBeDefined();
    fireEvent.click(screen.getByText('Открыть серверную версию'));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByDisplayValue('Другой текст')).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('loads history on demand, compares safely, copies and restores without losing local input on conflict', async () => {
    const draft = {
      id: 4, revision: 2, brief: { topic: 'Тема', goal: 'Цель' }, userId: 1,
      targetChannelId: null, targetChannelTitle: null, targetChannelUsername: null,
      title: 'B', draftText: 'B', status: 'ready', plannedFor: null, note: 'Заметка',
      targetFormat: 'text', variants: null, sourceAnalysisId: null, publishedPostId: null,
      publicationLinkedAt: null, createdAt: '', updatedAt: '', references: [],
    } satisfies NonNullable<StudioSessionState['draft']>;
    mockSelectionState.studioSession = { draft };
    const version = {
      id: 8, number: 1, createdAt: '2026-12-01T10:00:00Z', reason: 'initial',
      title: 'A', brief: { topic: 'Было' }, targetFormat: 'media',
      draftText: '<b>A</b><a href="javascript:alert(1)">ссылка</a>',
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ limit: 50, revision: 2, versions: [version] }))
      .mockResolvedValueOnce(Response.json({ draft: { ...draft, id: 9 } }))
      .mockResolvedValueOnce(Response.json({ error: 'Конфликт редакций' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ draft: {
        ...draft, draftText: version.draftText, title: 'A', brief: version.brief, revision: 3,
      } }));
    vi.stubGlobal('fetch', fetchMock);
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    render(<StudioEditor session={mockSelectionState.studioSession} personal onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={mockCloseStudio} />);
    fireEvent.change(screen.getByLabelText('Текст черновика Telegram'), { target: { value: 'Локальный B' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('История'));
    expect(screen.getByText(/Загружаем историю/)).toBeDefined();
    await screen.findByText(/Хранятся последние 50 версий/);
    expect(screen.getByLabelText('Версия для сравнения').textContent).toContain('Исходная версия');
    const previews = screen.getAllByLabelText('Превью текста Telegram');
    expect(previews[0].textContent).toBe('Локальный B');
    expect(previews[1].querySelector('strong')?.textContent).toBe('A');
    expect(previews[1].querySelector('a')).toBeNull();
    const restore = screen.getByText('Восстановить версию');
    fireEvent.click(restore);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByText('Создать копию как идею'));
    await screen.findByText(/Копия добавлена/);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ copyFrom: { draftId: 4, versionId: 8 } });
    fireEvent.click(restore);
    await screen.findByText('Конфликт редакций');
    expect(fetchMock.mock.calls[3][0]).toBe('/api/posts/drafts/4/versions/8/restore');
    expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toMatchObject({
      expectedRevision: 2, working: { draftText: 'Локальный B', brief: { goal: 'Цель' } },
    });
    expect(screen.getAllByLabelText('Превью текста Telegram')[0].textContent).toBe('Локальный B');
    fireEvent.click(restore);
    await screen.findByText('Восстановлена версия №1');
    expect(screen.getByDisplayValue(version.draftText)).toBeDefined();
    expect(screen.getByDisplayValue('Было')).toBeDefined();
    expect(screen.getByDisplayValue('Заметка')).toBeDefined();
  });

  it('keeps writing available with empty history and retries a failed load before checkpointing', async () => {
    mockSelectionState.studioSession = { referencePostIds: [], initialDraftText: 'A' };
    const draft = { id: 5, revision: 1, brief: {}, status: 'idea', variants: null, plannedFor: null, note: null, title: null, draftText: 'A', targetFormat: 'text' };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ draft }))
      .mockResolvedValueOnce(Response.json({ error: 'Нет связи' }, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ limit: 50, revision: 1, versions: [] }))
      .mockResolvedValueOnce(Response.json({ draft: { ...draft, revision: 2 } }));
    vi.stubGlobal('fetch', fetchMock);
    render(<StudioEditor session={mockSelectionState.studioSession} personal onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={mockCloseStudio} />);
    fireEvent.click(screen.getByText('Сохранить черновик'));
    fireEvent.click(await screen.findByText('История'));
    fireEvent.click(await screen.findByText('Обновить историю'));
    await screen.findByText(/История пока пуста/);
    fireEvent.click(screen.getByText('Зафиксировать версию'));
    await screen.findByText('Версия сохранена');
    expect(fetchMock.mock.calls[4][0]).toBe('/api/posts/drafts/5/versions');
    expect(JSON.parse(fetchMock.mock.calls[4][1].body)).toMatchObject({ expectedRevision: 1, working: { draftText: 'A' } });
    fireEvent.change(screen.getByLabelText('Текст черновика Telegram'), { target: { value: 'B' } });
    expect(screen.getByDisplayValue('B')).toBeDefined();
  });

  it('exports draft to Markdown and sends preview to personal Telegram bot or links to settings', async () => {
    mockSelectionState.studioSession = {
      referencePostIds: [],
      initialTitle: 'Пятничный отчёт',
      initialDraftText: '<b>Жирный заголовок</b> и <i>деталь</i>',
    };

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/posts/drafts' && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          json: async () => ({ recommendations: { slots: [], formatGuidance: null }, voiceProfile: null }),
        };
      }
      if (url === '/api/posts/drafts/preview' && init?.method === 'POST') {
        if (fetchMock.mock.calls.filter(([u]) => u === '/api/posts/drafts/preview').length === 1) {
          return {
            ok: false,
            json: async () => ({
              code: 'telegram_not_linked',
              error: 'Сначала привяжите личный Telegram в Настройках.',
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({ ok: true, chatIdMasked: '***4321', messageId: 900 }),
        };
      }
      return { ok: false, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<StudioEditor session={mockSelectionState.studioSession} personal onSelect={vi.fn()} onCreated={vi.fn()} onDeleted={mockCloseStudio} />);

    fireEvent.click(screen.getByRole('button', { name: 'Скачать .md' }));
    expect(mockDownloadMarkdown).toHaveBeenCalledWith(
      '# Пятничный отчёт\n\n**Жирный заголовок** и *деталь*',
      'post-draft-new.md',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Тест в Telegram-бот' }));
    expect(await screen.findByText('Сначала привяжите личный Telegram в Настройках.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Перейти в Настройки' })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Тест в Telegram-бот' }));
    expect(
      await screen.findByText('Тестовое превью отправлено в ваш Telegram-бот (чат ***4321).'),
    ).toBeDefined();
  });

  it('orders studio sections top-down inside site-shell, tracks split state and inserts expandable quotes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})));
    const { readFileSync } = await import('node:fs');
    const pageSource = readFileSync('src/app/studio/page.tsx', 'utf8');
    expect(pageSource).toContain('site-shell');
    expect(pageSource).not.toContain('max-w-[1800px]');

    render(
      <StudioEditor
        session={{ scope: { userId: 1, nicheId: 2 }, initialDraftText: 'Цитата' }}
        personal
        onSelect={vi.fn()}
        onCreated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const materials = screen.getByRole('region', { name: 'Материалы и редакционный бриф' });
    const textarea = screen.getByLabelText<HTMLTextAreaElement>('Текст черновика Telegram');
    const aiSection = screen.getByRole('region', { name: 'AI-редактор' });
    const planStatus = screen.getByLabelText('Статус черновика в студии');

    expect(materials.compareDocumentPosition(textarea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(textarea.compareDocumentPosition(aiSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(textarea.compareDocumentPosition(planStatus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const splitToggle = screen.getByRole('button', { name: 'Текст и превью' });
    expect(splitToggle.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Превью Telegram' }));
    expect(splitToggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(splitToggle);
    expect(splitToggle.getAttribute('aria-pressed')).toBe('true');

    const restoredTextarea = screen.getByLabelText<HTMLTextAreaElement>('Текст черновика Telegram');
    restoredTextarea.setSelectionRange(0, 6);
    fireEvent.click(screen.getByRole('button', { name: 'Сворач. цитата' }));
    expect(restoredTextarea.value).toBe('<blockquote expandable>Цитата</blockquote>');

    const briefFieldNames = [
      'Тема',
      'Цель',
      'Аудитория',
      'Тезис',
      'Угол',
      'Тон',
      'Объём',
      'Факты',
      'Ограничения',
      'Пожелания',
    ];
    for (const label of briefFieldNames) {
      const field = screen.getByLabelText<HTMLTextAreaElement>(label);
      expect(field.placeholder).toMatch(/^Напр\.: /);
      expect(field.value).toBe('');
    }
    const topicField = screen.getByLabelText<HTMLTextAreaElement>('Тема');
    fireEvent.change(topicField, { target: { value: 'Реальная тема поста' } });
    expect(topicField.value).toBe('Реальная тема поста');
  });
});
