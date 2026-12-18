/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/posts',
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="recharts-mock">{children}</div>
  ),
  BarChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Bar: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  CartesianGrid: () => null,
}));

const mocks = vi.hoisted(() => ({
  aiRequest: vi.fn(),
}));

vi.mock('@/lib/ai-request', () => ({
  aiRequest: mocks.aiRequest,
}));

import { PostSelectionProvider, usePostSelection } from '../PostSelectionContext';
import type { PostAnatomyResponse } from '@/lib/types';

function Trigger({ postId }: { postId: number }) {
  const { openAnalysis, studioSession } = usePostSelection();
  return (
    <button type="button" onClick={() => openAnalysis([postId])}>
      open-modal{studioSession && <span data-testid="entry">{JSON.stringify(studioSession)}</span>}
    </button>
  );
}

function makeAnatomy(hasDraftText = false): PostAnatomyResponse {
  return {
    myChannelGuidance: null,
    posts: [
      {
        id: 10,
        messageId: '777',
        publishedAt: '2026-11-20T10:00:00.000Z',
        contentType: 'text',
        isAd: false,
        deletedAt: null,
        hasImage: false,
        text: 'Почему 70% постов не дочитывают?\n\nРазбираем 3 причины.',
        channel: {
          id: 5,
          title: 'Канал Разбор',
          username: 'razbor',
          niche: 'tech',
          isMine: false,
        },
        metrics: {
          views: 3000,
          er: 14.5,
          err: 5.2,
          reactions: 90,
          topReactions: [{ emoji: '🔥', count: 50 }],
          comments: 12,
          forwards: 25,
        },
        baseline: {
          status: 'ready',
          sampleSize: 12,
          evidence: {
            status: 'sufficient',
            source: 'Канал Разбор',
            sampleSize: 12,
            periodStart: '2026-10-21T10:00:00.000Z',
            periodEnd: '2026-11-19T10:00:00.000Z',
            reason: 'Достаточная выборка для ориентира; статистическая уверенность не оценивалась',
          },
          medianViews: 1500,
          viewsMultiplier: 2.0,
          viewsPercentile: 88,
          medianEr: 10.0,
          erDelta: 4.5,
          medianErr: 3.1,
          errDelta: 2.1,
          medianForwards: 10,
          forwardsMultiplier: 2.5,
          forwardRatePer1k: 8.33,
          medianForwardRatePer1k: 5.0,
          commentRatePer1k: 4.0,
        },
        textAnatomy: {
          charCount: 54,
          utf16Length: 54,
          bucket: 'short',
          bucketLabel: 'Короткие (1-300 симв.)',
          fitsMediaCaption1024: true,
          fitsTextMessage4096: true,
          paragraphsCount: 2,
          avgParagraphLength: 26,
          signals: ['question_hook', 'numbers_hook', 'short_lead'],
        },
        ltvCurve: [
          {
            ageHours: 24,
            label: '24ч',
            views: 2500,
            shareOfCurrentPercent: 83.3,
            source: 'checkpoint',
          },
        ],
        hourlyImpulse: [
          {
            hourOffset: 0,
            hourStart: '2026-11-20T10:00:00.000Z',
            reactionsAdded: 35,
            forwardsAdded: 12,
          },
        ],
        hasHourlyImpulseData: true,
        myChannelFit: null,
        savedState: {
          isSaved: hasDraftText,
          hasDraftText,
        },
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe('PostAnalysisModal', () => {
  it('loads deterministic anatomy, runs AI analysis, saves to /reports explicitly, and sends takeaway to content plan', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/posts/analyze') {
        return {
          ok: true,
          json: async () => makeAnatomy(false),
        };
      }
      if (url === '/api/reports/post-analysis') {
        return {
          ok: true,
          json: async () => ({ reportId: 91, alreadySaved: false }),
        };
      }
      if (url === '/api/posts/drafts') {
        return {
          ok: true,
          json: async () => ({ draft: { id: 1, title: 'Кейс недели', status: 'idea' } }),
        };
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    mocks.aiRequest.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          analysis: {
            verdict: 'Пост сработал за счёт вопроса с цифрой',
            performanceSummary: '2.0x к медиане просмотров',
            postBreakdowns: [
              {
                postId: 10,
                hookMechanism: 'Контрастный вопрос',
                quote: 'Почему 70% постов не дочитывают?',
                structureFlow: 'Короткий лид + список',
                triggers: ['Любопытство'],
                weaknesses: ['Можно добавить финальный CTA'],
              },
            ],
            comparativeSynthesis: null,
            takeaways: [
              {
                referencePostId: 10,
                headline: 'Разбор 3 ошибок в заголовке',
                format: 'Короткий пост 300-500 зн.',
                hook: 'Почему 70% читателей уходят со 2-й строки?',
                outline: '1. Ошибка\n2. Пример\n3. Вопрос',
              },
            ],
          },
          meta: {
            postIds: [10],
            channelIds: [5],
            channelTitles: ['Канал Разбор'],
            generatedAt: '2026-11-20T12:00:00.000Z',
            myChannelTitle: null,
          },
        }),
        {
          status: 200,
          headers: { 'X-AI-Operation-Id': 'op_post_analysis_1' },
        },
      ),
    );

    render(
      <PostSelectionProvider>
        <Trigger postId={10} />
      </PostSelectionProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'open-modal' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Точечный разбор публикаций' })).toBeDefined();
      expect(screen.getByText('2.0x к медиане')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Запустить AI-разбор' }));

    await waitFor(() => {
      expect(screen.getByText('Пост сработал за счёт вопроса с цифрой')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить в архив отчётов' }));
    await waitFor(() => {
      expect(screen.getByText(/Открыть отчёт #91/)).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: 'В контент-план' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'В контент-плане' })).toBeDefined();
    });

    const savedCall = fetchMock.mock.calls.find(([u]) => u === '/api/posts/drafts');
    expect(savedCall).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'В Студию' }));
    expect(push).toHaveBeenCalledWith('/studio');
    expect(JSON.parse(screen.getByTestId('entry').textContent ?? '{}')).toMatchObject({
      initialTopic: 'Разбор 3 ошибок в заголовке', initialDraftText: expect.stringContaining('2. Пример'),
      referencePostIds: [10], sourceAnalysisId: expect.any(Number),
    });
  });

  it('provides Studio entry actions in header and per-takeaway cards without overwriting bookmarks', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/posts/analyze') {
        return { ok: true, json: async () => makeAnatomy(true) };
      }
      if (url === '/api/posts/drafts') {
        return { ok: true, json: async () => ({ draft: { id: 77 } }) };
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const confirmMock = vi.fn();
    vi.stubGlobal('confirm', confirmMock);

    mocks.aiRequest.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          analysis: {
            verdict: 'Разбор готов',
            performanceSummary: 'OK',
            postBreakdowns: [
              {
                postId: 10,
                hookMechanism: 'Вопрос',
                quote: 'Цитата',
                structureFlow: 'Абзацы',
                triggers: ['Факт'],
                weaknesses: [],
              },
            ],
            comparativeSynthesis: null,
            takeaways: [
              {
                referencePostId: 10,
                headline: 'Идея',
                format: 'Пост',
                hook: 'Заход',
                outline: 'План',
              },
            ],
          },
          meta: {
            postIds: [10],
            channelIds: [5],
            channelTitles: ['Канал Разбор'],
            generatedAt: '2026-11-20T12:00:00.000Z',
            myChannelTitle: null,
          },
        }),
        { status: 200, headers: { 'X-AI-Operation-Id': 'op_2' } },
      ),
    );

    render(
      <PostSelectionProvider>
        <Trigger postId={10} />
      </PostSelectionProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'open-modal' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Создать черновик в Студии' })).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: 'Запустить AI-разбор' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'В контент-план' })).toBeDefined());
    expect(screen.getByRole('button', { name: 'В Студию' })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'В контент-план' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'В контент-плане' })).toBeDefined());
    expect(confirmMock).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/posts/drafts')).toBe(true);
  });
});
