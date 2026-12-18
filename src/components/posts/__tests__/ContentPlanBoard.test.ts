/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ContentPlanBoard } from '../ContentPlanBoard';
import { PublicationCoverage } from '../PublicationCoverage';
import type { ContentPlanRecommendations, PostDraftItem } from '@/lib/types';

afterEach(() => {
  cleanup();
});

function makeDraft(overrides: Partial<PostDraftItem> = {}): PostDraftItem {
  return {
    id: 1,
    revision: 1,
    brief: {},
    userId: 5,
    targetChannelId: 1,
    targetChannelTitle: 'Мой канал',
    targetChannelUsername: 'mych',
    title: 'Пост-разбор #1',
    draftText: 'Пример текста черновика для контент-плана',
    status: 'idea',
    plannedFor: null,
    note: 'Адаптировать под пятничный выпуск',
    targetFormat: 'media',
    variants: { hooks: ['Хук 1'], ctas: ['CTA 1'] },
    sourceAnalysisId: null,
    publishedPostId: null,
    publicationLinkedAt: null,
    createdAt: '2026-11-11T09:00:00.000Z',
    updatedAt: '2026-11-11T09:00:00.000Z',
    references: [
      {
        id: 10,
        postId: 101,
        position: 0,
        post: {
          id: 101,
          channelId: 7,
          channelTitle: 'Tech News',
          channelUsername: 'tech_news',
          messageId: '101',
          text: 'Исходный текст референса',
          views: 4200,
          forwards: 26,
          publishedAt: '2026-11-10T10:00:00.000Z',
          contentType: 'photo',
        },
      },
    ],
    ...overrides,
  };
}

const recommendations: ContentPlanRecommendations = {
  slots: [
    {
      dateTime: '2026-11-19T15:00:00.000Z',
      dateKey: '2026-11-19',
      dayOfWeek: 4,
      hour: 18,
      label: 'Чт, 18:00',
      score: 91.2,
      avgViews: 5200,
    },
  ],
  formatGuidance: {
    channelId: 1,
    channelTitle: 'Мой канал',
    bestLengthBucket: 'medium',
    bestLengthLabel: 'Средние (301-1000 симв.)',
    recommendedRangeLabel: '300-1000 зн.',
    bestStructureSignal: 'question_hook',
    bestStructureLabel: 'Вопрос в зачине',
    withMediaRecommended: true,
    withLinksRecommended: false,
    summaryText: 'Оптимальный формат для вашего канала: 300-1000 зн. с медиа · Лучшие окна: Чт, 18:00',
  },
};

describe('ContentPlanBoard', () => {
  it('renders empty state, scratch CTA and recommendation banner when there are no drafts', () => {
    const onCreateFromScratch = vi.fn();
    render(
      React.createElement(ContentPlanBoard, {
        drafts: [],
        recommendations,
        onUpdateDraft: vi.fn(),
        onDeleteDraft: vi.fn(),
        onOpenStudio: vi.fn(),
        onCreateFromScratch,
      }),
    );

    expect(
      screen.getByText(
        'Оптимальный формат для вашего канала: 300-1000 зн. с медиа · Лучшие окна: Чт, 18:00',
      ),
    ).toBeDefined();
    expect(screen.getByText('Лучший приём: Вопрос в зачине')).toBeDefined();
    expect(
      screen.getByText(
        'В контент-плане пока нет черновиков. Нажмите «Новый пост с нуля» или выберите до 5 постов-референсов и отправьте их в Студию.',
      ),
    ).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Новый пост с нуля' }));
    expect(onCreateFromScratch).toHaveBeenCalledTimes(1);
  });

  it('groups drafts across 4 columns and triggers slot, inline save, status, studio and delete callbacks', async () => {
    const onUpdateDraft = vi.fn().mockResolvedValue(2);
    const onDeleteDraft = vi.fn().mockResolvedValue(undefined);
    const onOpenStudio = vi.fn();

    const drafts: PostDraftItem[] = [
      makeDraft({ id: 11, status: 'idea', title: 'Идея из референса' }),
      makeDraft({
        id: 12,
        status: 'ready',
        title: 'Пост с нуля для пятницы',
        plannedFor: '2026-11-19T15:00:00.000Z',
        draftText: 'Готовый заход',
        targetFormat: 'text',
        references: [],
      }),
    ];

    render(
      React.createElement(ContentPlanBoard, {
        drafts,
        recommendations,
        onUpdateDraft,
        onDeleteDraft,
        onOpenStudio,
        onCreateFromScratch: vi.fn(),
      }),
    );

    expect(screen.getByLabelText('Колонка: Идеи')).toBeDefined();
    expect(screen.getByLabelText('Колонка: В работе')).toBeDefined();
    expect(screen.getByLabelText('Колонка: Готово к публикации')).toBeDefined();
    expect(screen.getByLabelText('Колонка: Опубликовано')).toBeDefined();

    expect(screen.getByText('Идея из референса')).toBeDefined();
    expect(screen.getByText('Пост с нуля для пятницы')).toBeDefined();
    expect(screen.getByText('Tech News')).toBeDefined();
    expect(screen.getByText('С нуля')).toBeDefined();
    expect(screen.getByText('Реф.: 1')).toBeDefined();
    expect(screen.getAllByText('Заметка:')).toHaveLength(2);

    // Assign best slot for draft 11
    fireEvent.click(screen.getByRole('button', { name: 'Поставить в лучший слот: Чт, 18:00' }));
    await waitFor(() =>
      expect(onUpdateDraft).toHaveBeenCalledWith(11, { expectedRevision: 1, plannedFor: '2026-11-19T15:00:00.000Z' }),
    );

    // Edit and save draft text for draft 11
    const textareas = screen.getAllByLabelText('Текст черновика');
    fireEvent.change(textareas[0], { target: { value: 'Новый черновик поста' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(onUpdateDraft).toHaveBeenCalledWith(11, { expectedRevision: 1, draftText: 'Новый черновик поста' }),
    );

    // Change status of draft 11
    const selects = screen.getAllByLabelText('Статус карточки');
    fireEvent.change(selects[0], { target: { value: 'in_progress' } });
    await waitFor(() => expect(onUpdateDraft).toHaveBeenCalledWith(11, { expectedRevision: 1, status: 'in_progress' }));

    // Open draft in Studio
    const studioButtons = screen.getAllByRole('button', { name: 'Открыть в Студии' });
    fireEvent.click(studioButtons[0]);
    expect(onOpenStudio).toHaveBeenCalledWith(drafts[0]);

    // Delete draft 11
    const deleteButtons = screen.getAllByRole('button', { name: 'Удалить черновик' });
    fireEvent.click(deleteButtons[0]);
    await waitFor(() => expect(onDeleteDraft).toHaveBeenCalledWith(11));
  });

  it('keeps local input and its base revision across refresh and conflict', async () => {
    const onUpdateDraft = vi.fn().mockRejectedValue(new Error('Другая редакция'));
    const props = {
      recommendations, onUpdateDraft, onDeleteDraft: vi.fn(),
      onOpenStudio: vi.fn(), onCreateFromScratch: vi.fn(),
    };
    const { rerender } = render(React.createElement(ContentPlanBoard, { ...props, drafts: [makeDraft()] }));
    fireEvent.change(screen.getByLabelText('Текст черновика'), { target: { value: 'Мой ввод' } });
    rerender(React.createElement(ContentPlanBoard, {
      ...props, drafts: [makeDraft({ revision: 2, draftText: 'Новый текст' })],
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Другая редакция')).toBeDefined();
    expect(onUpdateDraft).toHaveBeenCalledWith(1, { expectedRevision: 1, draftText: 'Мой ввод' });
    expect(screen.getByDisplayValue('Мой ввод')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть в Студии' }));
    expect(props.onOpenStudio).toHaveBeenCalledWith(expect.objectContaining({ revision: 1, draftText: 'Мой ввод' }));
  });

  it('sends saved draft preview to Telegram bot from board card button', async () => {
    const fetcher = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/posts/drafts/11/preview' && init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({ ok: true, chatIdMasked: '***4321', messageId: 120 }),
        };
      }
      return { ok: true, json: async () => ({ summary: null }) };
    });
    vi.stubGlobal('fetch', fetcher);

    try {
      render(
        React.createElement(ContentPlanBoard, {
          drafts: [makeDraft({ id: 11, status: 'ready', draftText: 'Готовый текст' })],
          recommendations: null,
          onUpdateDraft: vi.fn(),
          onDeleteDraft: vi.fn(),
          onOpenStudio: vi.fn(),
          onCreateFromScratch: vi.fn(),
        }),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Отправить превью в Telegram-бот' }));
      await waitFor(() =>
        expect(
          fetcher.mock.calls.some(
            ([url, init]) =>
              url === '/api/posts/drafts/11/preview' &&
              (init as RequestInit | undefined)?.method === 'POST',
          ),
        ).toBe(true),
      );
      expect(
        await screen.findByText('Превью черновика #11 отправлено в Telegram-бот (чат ***4321).'),
      ).toBeDefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
it('keeps the publication picker open when saving a link fails',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({posts:[{id:20,text:'Целевая публикация',publishedAt:'2026-11-10T12:00:00Z'}],hasMore:false,noMyChannel:false})}));
 try {
  render(React.createElement(ContentPlanBoard,{drafts:[makeDraft()],recommendations:null,onUpdateDraft:vi.fn().mockRejectedValue(new Error('Связь отклонена')),onDeleteDraft:vi.fn(),onOpenStudio:vi.fn(),onCreateFromScratch:vi.fn()}));
  fireEvent.click(screen.getByText('Связать с публикацией'));
  fireEvent.click(await screen.findByText(/Целевая публикация/));
  await waitFor(()=>expect(screen.getAllByText('Связь отклонена').length).toBeGreaterThan(0));
  expect(screen.getByLabelText('Поиск публикации')).toBeDefined();
 }finally{vi.unstubAllGlobals();}
});

describe('PublicationCoverage', () => {
  it('renders coverage window cards, median table, switches period, and shows errors', async () => {
    const summaryPayload = {
      summary: {
        coverage: {
          periodStart: '2026-10-19T00:00:00.000Z',
          periodEnd: '2026-11-18T00:00:00.000Z',
          calculatedAt: '2026-11-18T00:00:00.000Z',
          publications: 4,
          deletedPublications: 1,
          windows: [
            { hours: 24, pending: 0, measured: 3, missed: 0, deleted: 1, denominator: 3, completenessPercent: 100 },
            { hours: 48, pending: 1, measured: 2, missed: 1, deleted: 0, denominator: 3, completenessPercent: 66.7 },
          ],
        },
        timeZone: 'Europe/Moscow',
        unavailable: 0,
        removedLinks: 1,
        groups: [
          {
            contentType: 'text',
            isAd: false,
            publications: 4,
            windows: [
              { hours: 24, measured: 3, comparable: 2, above: 1, equal: 1, below: 0, withoutBaseline: 1 },
              { hours: 48, measured: 2, comparable: 2, above: 2, equal: 0, below: 0, withoutBaseline: 0 },
            ],
          },
        ],
      },
    };

    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => summaryPayload })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Ошибка' }) });
    vi.stubGlobal('fetch', fetcher);

    try {
      render(React.createElement(PublicationCoverage, { revision: [] }));

      expect(await screen.findByText('Окно 24 ч')).toBeDefined();
      expect(screen.getByText('Окно 48 ч')).toBeDefined();
      expect(screen.getByText('100%')).toBeDefined();
      expect(screen.getByText('66.7%')).toBeDefined();
      expect(screen.getByText('Сравнение с индивидуальной исторической медианой')).toBeDefined();
      expect(screen.getAllByText('text (обычные), 4 публ.')).toHaveLength(2);
      expect(screen.getByText('Как считается сравнение')).toBeDefined();

      fireEvent.change(screen.getByLabelText('Эффективность публикаций за'), { target: { value: '7' } });

      await waitFor(() =>
        expect(fetcher).toHaveBeenCalledWith(
          '/api/posts/saved?coverageDays=7&summaryOnly=true',
          expect.any(Object),
        ),
      );
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('Не удалось загрузить полноту замеров');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
