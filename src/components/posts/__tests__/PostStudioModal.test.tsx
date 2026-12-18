/** @vitest-environment jsdom */
import React from 'react';
import type { StudioSessionState } from '../PostSelectionContext';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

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

import { PostStudioModal } from '../PostStudioModal';

describe('PostStudioModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSelectionState.selectedPosts = [];
    mockSelectionState.studioSession = null;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders nothing when studioSession is null', () => {
    const { container } = render(<PostStudioModal />);
    expect(container.innerHTML).toBe('');
  });

  it('generates AI draft from scratch, applies hook chip, checks 1024/4096 limits, renders safe AST preview and saves draft', async () => {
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
      render(<PostStudioModal />);

      expect(await screen.findByText(/Профиль голоса «Мой канал B2B»/)).toBeDefined();
      expect(screen.getByText('С нуля (без референса)')).toBeDefined();

      // Switch to media limit 1024
      fireEvent.click(screen.getByRole('button', { name: 'С медиа · 1024' }));
      expect(screen.getByText('0 / 1024')).toBeDefined();

      // Generate draft via AI
      fireEvent.click(screen.getByRole('button', { name: 'Сгенерировать черновик AI' }));
      await waitFor(() =>
        expect(mockAiRequest).toHaveBeenCalledWith(
          '/api/ai/post-studio/draft',
          expect.objectContaining({ method: 'POST' }),
        ),
      );

      expect(await screen.findByText('Новый сильный хук в одну строку')).toBeDefined();

      // Apply hook chip
      fireEvent.click(screen.getByText('Новый сильный хук в одну строку'));
      const textarea = screen.getByLabelText('Текст черновика Telegram') as HTMLTextAreaElement;
      expect(textarea.value).toContain('Новый сильный хук в одну строку');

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
    } finally {
      window.removeEventListener('tgmon:draft-saved', listener);
    }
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
      .mockResolvedValueOnce(Response.json({ error: 'Конфликт редакций' }, { status: 409 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PostStudioModal />);
    expect(screen.getByDisplayValue('Тема')).toBeDefined();
    fireEvent.change(screen.getByDisplayValue('Кейс'), { target: { value: 'Интервью' } });
    const save = screen.getByRole('button', { name: 'Сохранить изменения' });
    fireEvent.click(save);
    await screen.findByText('Черновик сохранён в контент-план');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      expectedRevision: 2, brief: { topic: 'Тема', angle: 'Интервью' },
    });
    fireEvent.change(screen.getByLabelText('Текст черновика Telegram'), { target: { value: 'Свой текст' } });
    fireEvent.click(save);
    await screen.findByText('Конфликт редакций');
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toMatchObject({ expectedRevision: 3 });
    expect(screen.getByDisplayValue('Свой текст')).toBeDefined();
    expect(screen.getByDisplayValue('Интервью')).toBeDefined();
    expect(mockCloseStudio).not.toHaveBeenCalled();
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

    render(<PostStudioModal />);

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
});
