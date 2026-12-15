/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BestTimeRecommendation, ChannelMetrics } from '@/lib/types';
import { channel } from '@/lib/__tests__/fixtures/channel-metrics';
import { BestTimeWidget } from '../BestTimeWidget';
import { MyChannelCard } from '../MyChannelCard';
import { WatchlistWidget } from '../WatchlistWidget';
import { TrendSpotterWidget } from '../TrendSpotterWidget';
import { ChannelsDesktopTable } from '../channel/ChannelsDesktopTable';
import { ChannelsMobileList } from '../channel/ChannelsMobileList';
import { ChannelHeader } from '../channel/ChannelHeader';
import { DataEvidenceDetails } from '../DataEvidenceDetails';
import { OperationsMonitorSettings } from '../settings/OperationsMonitorSettings';
import { CitationIndexCell } from '../channel/cells/CitationIndexCell';
import { MetricCell, AdShareCell, getRateMetricColorClass } from '../channel/cells/MetricCell';
import { formatChannelTelegramUrl, serializeChannelsCsv } from '@/lib/exportData';

vi.mock('../AudienceDemographics', () => ({ AudienceDemographics: () => null }));

const recommendation: BestTimeRecommendation = {
  bestDay: 1, bestHour: 12, score: 50, avgViews: 200, avgVr: 25, postCount: 2,
  heatmap: [{ day: 1, hour: 12, score: 50, avgViews: 200, avgVr: 25, postCount: 2 }],
};
const report = {
  createdAt: '2026-09-16T12:00:00Z',
  data: { summary: 'Example summary', trends: [{ topic: 'Example trend', description: 'Description', channels: [], quote: '' }] },
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('metric presentation', () => {
  it('keeps the hero metrics and partial-history context visible', () => {
    render(React.createElement(MyChannelCard, {
      channel: {
        ...channel,
        delta7d: { abs: 10, percent: 1, coverageDays: 3 },
        avgViews24h: 1050,
        avgViews7d: 1190,
        citationIndex: 3.43,
      },
      onOpenAddModal: vi.fn(),
    }));

    expect(screen.getByText('Динамика · 7д')).toBeDefined();
    expect(screen.getByText('+1.0% · 3/7д')).toBeDefined();
    expect(screen.getByText('30 за 30д · 1/д')).toBeDefined();
    expect(screen.getByText('1 050')).toBeDefined();
    expect(screen.getByText('1 190 за 7д')).toBeDefined();
    expect(screen.getByText('3.43')).toBeDefined();
  });

  it.each(['card', 'favorites'])('renders ERR rather than VR in %s', variant => {
    render(variant === 'card'
      ? React.createElement(MyChannelCard, { channel, onOpenAddModal: vi.fn() })
      : React.createElement(WatchlistWidget, { channels: [channel] }));
    expect(screen.getByText('2.5%')).toBeDefined();
    expect(screen.queryByText('50%')).toBeNull();
    expect(screen.getAllByText('0').length).toBeGreaterThan(0);
  });

  it.each(['card', 'favorites'])('renders CR for groups in %s', variant => {
    const group: ChannelMetrics = { ...channel, type: 'group' };
    render(variant === 'card'
      ? React.createElement(MyChannelCard, { channel: group, onOpenAddModal: vi.fn() })
      : React.createElement(WatchlistWidget, { channels: [group] }));
    expect(screen.getByText('3.75%')).toBeDefined();
    expect(screen.queryByText('2.5%')).toBeNull();
  });

  it.each([
    ['не постил 7д', 'Нет постов за последние 7 дней'],
    ['нет постов за 24ч', 'Нет постов за последние 24 часа'],
  ])('explains %s with a labelled dot without hiding genuine zero values', (reason, label) => {
    const { rerender } = render(React.createElement(MetricCell, { value: null, reason }));
    const marker = screen.getByRole('img', { name: label });
    expect(marker.title).toBe(label);
    expect(marker.textContent).toBe('');
    expect(screen.queryByText(/No posts/)).toBeNull();
    rerender(React.createElement(MetricCell, { value: 0, suffix: '%', reason }));
    expect(screen.getByText('0%')).toBeDefined();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('uses the API VR percentage directly, including zero', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      ...recommendation,
      heatmap: [...recommendation.heatmap, { ...recommendation.heatmap[0], hour: 14, avgVr: 0, score: 10 }],
    }) }));
    render(React.createElement(BestTimeWidget));
    expect(await screen.findByText('25.0%')).toBeDefined();
    expect(screen.getByText('0.0%')).toBeDefined();
    expect(screen.queryByText(/NaN/)).toBeNull();
    expect(screen.queryByText(/Средний ERR/)).toBeNull();
  });

  it.each([null, { ...recommendation, heatmap: [] }])('explains absent recommendation data', async data => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => data }));
    render(React.createElement(BestTimeWidget));
    expect(await screen.findByText(/Недостаточно публикаций/)).toBeDefined();
  });

  it('shows a request failure instead of an empty recommendation', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    render(React.createElement(BestTimeWidget));
    expect((await screen.findByRole('alert')).textContent).toContain('Не удалось загрузить');
  });
});

describe('trend radar disclosure', () => {
  it('opens and closes without generating a report or repeating the fetch', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => report });
    vi.stubGlobal('fetch', fetcher);
    render(React.createElement(TrendSpotterWidget));
    await screen.findByText('Example trend');
    const toggle = screen.getByRole('button', { name: 'Радар трендов' });
    const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel?.hidden).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel?.hidden).toBe(false);
    fireEvent.click(toggle);
    expect(panel?.hidden).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('/api/stats/trends');
  });

  it('keeps generation failures visible while collapsed and preserves the old report', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => report })
      .mockResolvedValueOnce(new Response(JSON.stringify({error:'Example failure'}),{status:500}));
    vi.stubGlobal('fetch', fetcher);
    render(React.createElement(TrendSpotterWidget));
    const refresh = screen.getByRole('button', { name: 'Обновить радар' });
    await waitFor(() => expect(refresh.hasAttribute('disabled')).toBe(false));
    fireEvent.click(refresh);
    expect((await screen.findByRole('alert')).textContent).toContain('Example failure');
    expect(screen.getByText('Example trend')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Радар трендов' }).getAttribute('aria-expanded')).toBe('false');
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('shows a connection error without a development overlay and keeps the last report', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => report })
      .mockResolvedValueOnce(new Response(JSON.stringify({error:'fetch failed'}),{status:503})));
    render(React.createElement(TrendSpotterWidget));
    const refresh = screen.getByRole('button', { name: 'Обновить радар' });
    await waitFor(() => expect(refresh.hasAttribute('disabled')).toBe(false));

    fireEvent.click(refresh);

    expect((await screen.findByRole('alert')).textContent).toContain('Не удалось связаться с OpenRouter');
    expect(screen.getByText('Example trend')).toBeDefined();
    expect(consoleError).not.toHaveBeenCalled();
  });
});

it('exposes sortable English headers as buttons and announces sorting', () => {
  const onSort = vi.fn();
  render(React.createElement(ChannelsDesktopTable, {
    channels: [{ ...channel, sparkline7d: [] }], sortField: 'members', sortOrder: 'desc', onSort,
    localFavorites: {}, onToggleFavorite: vi.fn(),
  }));
  expect(screen.queryByRole('columnheader', { name: 'Act.' })).toBeNull();
  expect(screen.queryByTitle('Поставить на паузу')).toBeNull();
  expect(screen.queryByTitle('Возобновить сбор')).toBeNull();
  const header = screen.getByRole('columnheader', { name: 'Subs' });
  expect(header.getAttribute('aria-sort')).toBe('descending');
  fireEvent.click(screen.getByRole('button', { name: 'Subs' }));
  expect(onSort).toHaveBeenCalledWith('members');
});

it('keeps table headers compact and explains their time windows on hover', () => {
  render(React.createElement(ChannelsDesktopTable, {
    channels: [{ ...channel, isMine: true, sparkline7d: [] }],
    sortField: 'members', sortOrder: 'desc', onSort: vi.fn(),
    localFavorites: {}, onToggleFavorite: vi.fn(),
  }));

  expect(screen.getByText('Trend').getAttribute('title')).toBe('тренд за 7 дней');
  expect(screen.getByText('Posts').getAttribute('title')).toBe('Кол-во постов за 7 и 30 дней, среднее кол-во постов в день');
  for (const label of ['AVG.V', 'VR', 'ER', 'ERR', 'Ads', '% of', 'CI']) {
    expect(screen.getByText(label).getAttribute('title')).toBeTruthy();
  }
  expect(screen.queryByText('Ad Load')).toBeNull();
  expect(screen.queryByText('% of mine')).toBeNull();
  expect(screen.queryByText(/^\(7d\)$/)).toBeNull();
  expect(screen.queryByText(/^\(7d \/ 30d\)$/)).toBeNull();
  expect(screen.queryByText(/^\(24h \/ 7d\)$/)).toBeNull();
  expect(screen.queryByText('100% (база)')).toBeNull();
  expect(screen.getByText('100%')).toBeDefined();
});

it('shows view counts without thousands separators in the two compact columns', () => {
  render(React.createElement(ChannelsDesktopTable, {
    channels: [{ ...channel, lastPostViews: 1508, avgViews24h: 3042, avgViews7d: 2735, sparkline7d: [] }],
    sortField: 'members', sortOrder: 'desc', onSort: vi.fn(),
    localFavorites: {}, onToggleFavorite: vi.fn(),
  }));

  for (const value of ['1508', '3042', '2735']) {
    expect(screen.getByText(value)).toBeDefined();
  }
  expect(screen.queryByText(/1[\s\u00a0]508|3[\s\u00a0]042|2[\s\u00a0]735/)).toBeNull();
});

it('exports full Telegram channel URLs in a separate CSV column', () => {
  expect(formatChannelTelegramUrl('Lady_Ista')).toBe('https://t.me/Lady_Ista');
  expect(formatChannelTelegramUrl('@kinky_events_ua')).toBe('https://t.me/kinky_events_ua');
  expect(formatChannelTelegramUrl(null)).toBe('');

  const csv = serializeChannelsCsv([
    { ...channel, title: 'Lady Ista', username: 'Lady_Ista' },
    { ...channel, title: 'Kinky Events', username: 'kinky_events_ua' },
  ], false);
  const [headerLine, row1, row2] = csv.split('\n');
  expect(headerLine.split(',').slice(0, 3)).toEqual(['Название', 'Username', 'Ссылка']);
  expect(row1.split(',').slice(0, 3)).toEqual(['"Lady Ista"', "'@Lady_Ista", 'https://t.me/Lady_Ista']);
  expect(row2.split(',').slice(0, 3)).toEqual(['"Kinky Events"', "'@kinky_events_ua", 'https://t.me/kinky_events_ua']);
});

describe('CitationIndexCell and metric cell helpers', () => {
  it('renders positive citation index in emerald on desktop and mobile', () => {
    const channelWithPositiveCi: ChannelMetrics = {
      ...channel,
      citationIndex: 4.2,
      delta30d: { abs: 20, percent: 2 },
    };

    const { rerender } = render(React.createElement(CitationIndexCell, { channel: channelWithPositiveCi, variant: 'desktop' }));
    const desktopBadge = screen.getByText('4.2');
    expect(desktopBadge.className).toContain('text-emerald-400');
    expect(desktopBadge.getAttribute('title')).toBe('Индекс цитирования: 4.2');

    rerender(React.createElement(CitationIndexCell, { channel: channelWithPositiveCi, variant: 'mobile' }));
    const mobileStrong = screen.getByText('4.2');
    expect(mobileStrong.className).toContain('text-emerald-400');
    expect(mobileStrong.parentElement?.getAttribute('title')).toBe('Индекс цитирования: 4.2');
  });

  it('handles zero and absent citation index on desktop and mobile', () => {
    const channelWithZeroCi: ChannelMetrics = {
      ...channel,
      citationIndex: 0,
      delta30d: { abs: 10, percent: 1 },
    };
    const channelWithoutCi: ChannelMetrics = {
      ...channel,
      citationIndex: null,
    };

    const { rerender, container } = render(React.createElement(CitationIndexCell, { channel: channelWithZeroCi, variant: 'desktop' }));
    const zeroBadge = screen.getByText('0');
    expect(zeroBadge.className).toContain('text-slate-400');
    expect(zeroBadge.getAttribute('title')).toBe('Индекс цитирования: 0');

    rerender(React.createElement(CitationIndexCell, { channel: channelWithoutCi, variant: 'desktop' }));
    const emptyBadge = screen.getByText('-');
    expect(emptyBadge.className).toContain('text-slate-400');
    expect(emptyBadge.getAttribute('title')).toBeNull();

    rerender(React.createElement(CitationIndexCell, { channel: channelWithoutCi, variant: 'mobile' }));
    expect(container.firstChild).toBeNull();
  });

  it('highlights suspicious growth with low citation index and shows fraud warning', () => {
    const suspiciousChannel: ChannelMetrics = {
      ...channel,
      citationIndex: 0.2,
      delta30d: { abs: 180, percent: 18 },
    };

    const { container, rerender } = render(
      React.createElement(CitationIndexCell, { channel: suspiciousChannel, variant: 'desktop' })
    );
    const desktopBadge = screen.getByText('0.2');
    expect(desktopBadge.className).toContain('text-rose-400');
    expect(desktopBadge.getAttribute('title')).toContain('Подозрение на накрутку');
    expect(container.querySelector('svg')).not.toBeNull();

    rerender(React.createElement(CitationIndexCell, { channel: suspiciousChannel, variant: 'mobile' }));
    const mobileStrong = screen.getByText('0.2');
    expect(mobileStrong.className).toContain('text-rose-400');
    expect(mobileStrong.parentElement?.getAttribute('title')).toContain('Подозрение на накрутку');
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('computes rate thresholds and adShare styling consistently', () => {
    expect(getRateMetricColorClass('vr', 25)).toBe('text-emerald-400');
    expect(getRateMetricColorClass('vr', 15)).toBe('text-amber-400');
    expect(getRateMetricColorClass('vr', 5)).toBe('text-slate-400');
    expect(getRateMetricColorClass('er', 2.5)).toBe('text-emerald-400');
    expect(getRateMetricColorClass('err', 1.5)).toBe('text-amber-400');
    expect(getRateMetricColorClass('err', null)).toBe('');

    const { rerender } = render(
      React.createElement(AdShareCell, { adShare: { percent: 35, level: 'high' }, variant: 'desktop' })
    );
    expect(screen.getByText('35%').className).toContain('text-rose-400');

    rerender(React.createElement(AdShareCell, { adShare: { percent: 0, level: 'none' }, variant: 'mobile' }));
    expect(screen.getByText('-').className).toContain('text-white');
  });
});

describe('unified Last Fact accent and disclosure blocks', () => {
  it('uses unified text-emerald-400 accent for Last Fact across desktop table, mobile list, and channel header', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ estimatedPricePerPost: 375, cpm: 0, confidence: 'high' }),
    }));
    const targetChannel: ChannelMetrics = { ...channel, lastPostViews: 4321, sparkline7d: [] };

    const { container, rerender } = render(React.createElement(ChannelsDesktopTable, {
      channels: [targetChannel],
      sortField: 'members',
      sortOrder: 'desc',
      onSort: vi.fn(),
      localFavorites: {},
      onToggleFavorite: vi.fn(),
    }));
    const desktopCell = screen.getByText('4321').closest('td');
    expect(desktopCell?.className).toContain('text-emerald-400');
    expect(container.innerHTML).not.toContain('text-[#6cd733]');

    rerender(React.createElement(ChannelsMobileList, {
      channels: [targetChannel],
      localFavorites: {},
      onToggleFavorite: vi.fn(),
    }));
    const mobileVal = screen.getByText('4 321').closest('div');
    expect(mobileVal?.className).toContain('text-emerald-400');
    expect(container.innerHTML).not.toContain('text-[lime]');

    rerender(React.createElement(ChannelHeader, {
      channel: targetChannel,
      period: '7d',
      onPeriodChange: vi.fn(),
      onMineChanged: vi.fn(),
    }));
    await screen.findByText('375 ₴');
    const headerVal = screen.getByText('4 321');
    expect(headerVal.className).toContain('text-emerald-400');
  });

  it('renders styled DataEvidenceDetails with labels for sufficient, partial, and fallback evidence', () => {
    const baseEvidence = {
      status: 'sufficient' as const,
      sampleSize: 18,
      source: 'Посты конкурентов',
      reason: 'Достаточная выборка за 30 дней',
      updatedAt: '2026-11-18T10:00:00.000Z',
      periodStart: '2026-10-19',
      periodEnd: '2026-11-18',
    };

    const { rerender } = render(React.createElement(DataEvidenceDetails, { evidence: baseEvidence }));
    expect(screen.getByText('Основания рекомендации · 18 публикаций')).toBeDefined();
    expect(screen.getByText(/Достаточная выборка за 30 дней/)).toBeDefined();

    rerender(React.createElement(DataEvidenceDetails, {
      evidence: { ...baseEvidence, status: 'partial', sampleSize: 4 },
    }));
    expect(screen.getByText('Ограниченные данные · 4 публикаций')).toBeDefined();

    rerender(React.createElement(DataEvidenceDetails, { evidence: baseEvidence, fallback: true }));
    expect(screen.getByText('Резервный ориентир · 18 публикаций')).toBeDefined();
  });

  it('renders publicationRuns in OperationsMonitorSettings with localized status labels', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        latestJob: null,
        jobs: [],
        summary: { lastSuccessfulAt: null, successRate7dPercent: null, activeChannels: 2, disabledWithErrors: 0 },
        problemChannels: [],
        publicationRuns: [
          {
            id: 'run-1',
            startedAt: '2026-11-18T08:00:00.000Z',
            updatedAt: '2026-11-18T08:02:00.000Z',
            endedAt: '2026-11-18T08:02:00.000Z',
            status: 'PARTIAL',
            candidates: 5,
            processed: 5,
            saved: 4,
            errors: 1,
            limited: 0,
            deleted: 0,
            noResponse: 0,
            invalidViews: 0,
          },
          {
            id: 'run-2',
            startedAt: '2026-11-18T09:00:00.000Z',
            updatedAt: '2026-11-18T09:00:10.000Z',
            endedAt: null,
            status: 'RUNNING',
            candidates: 2,
            processed: 0,
            saved: 0,
            errors: 0,
            limited: 0,
            deleted: 0,
            noResponse: 0,
            invalidViews: 0,
          },
        ],
      }),
    }));

    render(React.createElement(OperationsMonitorSettings));
    expect(await screen.findByText('Частично')).toBeDefined();
    expect(screen.getByText('Нет итога прохода')).toBeDefined();
    expect(screen.getByText(/Кандидаты: 5; обработано: 5; новых точек: 4/)).toBeDefined();
  });

  it('renders accessible favorite toggle buttons in ChannelsMobileList with aria-label and aria-pressed', () => {
    const onToggleFavorite = vi.fn();
    const unfavoritedChannel: ChannelMetrics = { ...channel, id: 101, isMine: false, isFavorite: false };
    const { rerender } = render(React.createElement(ChannelsMobileList, {
      channels: [unfavoritedChannel],
      localFavorites: {},
      onToggleFavorite,
    }));

    const addFavBtn = screen.getByRole('button', { name: 'Добавить в избранное' });
    expect(addFavBtn.getAttribute('aria-pressed')).toBe('false');
    expect(addFavBtn.getAttribute('type')).toBe('button');
    fireEvent.click(addFavBtn);
    expect(onToggleFavorite).toHaveBeenCalledWith(expect.anything(), 101, false);

    rerender(React.createElement(ChannelsMobileList, {
      channels: [unfavoritedChannel],
      localFavorites: { 101: true },
      onToggleFavorite,
    }));
    const removeFavBtn = screen.getByRole('button', { name: 'Убрать из избранного' });
    expect(removeFavBtn.getAttribute('aria-pressed')).toBe('true');
  });
});
