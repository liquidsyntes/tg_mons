'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  BookmarkCheck,
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { aiRequest } from '@/lib/ai-request';
import { aiPostAnalysisToMarkdown, downloadMarkdown } from '@/lib/ai-markdown';
import { POST_EXTENDED_SIGNAL_LABELS } from '@/lib/metrics/post-anatomy';
import type {
  AnalyzedPostAnatomy,
  PostAnalysisAiResult,
  PostAnalysisAiTakeaway,
  PostAnalysisReportMeta,
  PostAnatomyResponse,
} from '@/lib/types';
import { formatNumber, formatPercent } from '@/lib/utils';
import { DataEvidenceDetails } from '@/components/DataEvidenceDetails';
import { HelpPopover } from '@/components/help/HelpPopover';
import { AIPostAnalysisReport } from '@/components/AIPostAnalysisReport';
import { buildTelegramPostUrl } from '@/components/channel/PostReaderModal';
import { usePostSelection } from './PostSelectionContext';

function formatMultiplier(value: number | null): string {
  if (value === null) return 'н/д';
  return `${value.toFixed(1)}x`;
}

function formatDelta(value: number | null, suffix = ' п.п.'): string {
  if (value === null) return 'н/д';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}${suffix}`;
}

function buildTakeawayDraftText(takeaway: PostAnalysisAiTakeaway): string {
  return [
    takeaway.headline,
    `Формат: ${takeaway.format}`,
    '',
    takeaway.hook,
    '',
    takeaway.outline,
  ]
    .join('\n')
    .trim()
    .slice(0, 4000);
}

export function PostAnalysisModal() {
  const {
    activeAnalysisPostIds,
    closeAnalysis,
    openStudioWithBrief,
  } = usePostSelection();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [anatomy, setAnatomy] = useState<PostAnatomyResponse | null>(null);
  const [activeImpulsePostId, setActiveImpulsePostId] = useState<number | null>(null);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiPayload, setAiPayload] = useState<{
    analysis: PostAnalysisAiResult;
    meta: PostAnalysisReportMeta;
    operationId: string | null;
  } | null>(null);

  const [savingArchive, setSavingArchive] = useState(false);
  const [savedReportId, setSavedReportId] = useState<number | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [savingTakeawayKey, setSavingTakeawayKey] = useState<string | null>(null);
  const [savedTakeawayKeys, setSavedTakeawayKeys] = useState<Record<string, boolean>>({});
  const [takeawayError, setTakeawayError] = useState<string | null>(null);

  const requestKey = activeAnalysisPostIds ? activeAnalysisPostIds.join(',') : '';

  const loadAnatomy = useCallback(async (postIds: readonly number[], signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/posts/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postIds }),
        signal,
      });
      const json = (await response.json().catch(() => null)) as
        | (PostAnatomyResponse & { error?: string })
        | null;
      if (!response.ok || !json || !Array.isArray(json.posts)) {
        throw new Error(json?.error || 'Не удалось загрузить аналитику публикаций');
      }
      setAnatomy(json);
      setActiveImpulsePostId(json.posts[0]?.id ?? null);
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : 'Ошибка загрузки');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!activeAnalysisPostIds || activeAnalysisPostIds.length === 0) {
      setAnatomy(null);
      setError(null);
      setAiPayload(null);
      setAiError(null);
      setSavedReportId(null);
      setArchiveError(null);
      setSavedTakeawayKeys({});
      setTakeawayError(null);
      return;
    }

    setAiPayload(null);
    setAiError(null);
    setSavedReportId(null);
    setArchiveError(null);
    setSavedTakeawayKeys({});
    setTakeawayError(null);

    const controller = new AbortController();
    void loadAnatomy(activeAnalysisPostIds, controller.signal);
    return () => controller.abort();
  }, [requestKey, activeAnalysisPostIds, loadAnatomy]);

  useEffect(() => {
    if (!activeAnalysisPostIds || activeAnalysisPostIds.length === 0) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeAnalysis();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeAnalysisPostIds, closeAnalysis]);

  const activeImpulsePost: AnalyzedPostAnatomy | null = useMemo(() => {
    if (!anatomy || anatomy.posts.length === 0) return null;
    return anatomy.posts.find((post) => post.id === activeImpulsePostId) ?? anatomy.posts[0];
  }, [anatomy, activeImpulsePostId]);

  if (!activeAnalysisPostIds || activeAnalysisPostIds.length === 0) {
    return null;
  }

  async function handleRunAi() {
    if (!activeAnalysisPostIds) return;
    setAiLoading(true);
    setAiError(null);
    setArchiveError(null);
    setSavedReportId(null);
    try {
      const response = await aiRequest('/api/ai/post-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postIds: activeAnalysisPostIds }),
      });
      const json = (await response.json().catch(() => null)) as {
        analysis?: PostAnalysisAiResult;
        meta?: PostAnalysisReportMeta;
        error?: string;
      } | null;
      if (!response.ok || !json?.analysis || !json.meta) {
        throw new Error(json?.error || 'Не удалось выполнить AI-разбор');
      }
      setAiPayload({
        analysis: json.analysis,
        meta: json.meta,
        operationId: response.headers.get('X-AI-Operation-Id'),
      });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Ошибка AI-разбора');
    } finally {
      setAiLoading(false);
    }
  }

  async function handleSaveToArchive() {
    if (!aiPayload?.operationId) return;
    setSavingArchive(true);
    setArchiveError(null);
    try {
      const response = await fetch('/api/reports/post-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operationId: aiPayload.operationId }),
      });
      const json = (await response.json().catch(() => null)) as {
        reportId?: number;
        error?: string;
      } | null;
      if (!response.ok || typeof json?.reportId !== 'number') {
        throw new Error(json?.error || 'Не удалось сохранить отчёт в архив');
      }
      setSavedReportId(json.reportId);
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Ошибка сохранения в архив');
    } finally {
      setSavingArchive(false);
    }
  }

  async function handleCopyTakeaway(takeaway: PostAnalysisAiTakeaway, key: string) {
    const text = buildTakeawayDraftText(takeaway);
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    } catch {
      setTakeawayError('Не удалось скопировать текст в буфер обмена');
    }
  }

  async function handleSendToContentPlan(takeaway: PostAnalysisAiTakeaway, key: string) {
    setSavingTakeawayKey(key);
    setTakeawayError(null);
    try {
      const refIds =
        activeAnalysisPostIds && activeAnalysisPostIds.length > 0
          ? activeAnalysisPostIds
          : [takeaway.referencePostId];
      const response = await fetch('/api/posts/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: takeaway.headline.slice(0, 200),
          draftText: buildTakeawayDraftText(takeaway),
          status: 'idea',
          referencePostIds: refIds,
          ...(savedReportId ? { sourceAnalysisId: savedReportId } : {}),
        }),
      });
      const json = (await response.json().catch(() => null)) as {
        error?: string;
        draft?: unknown;
      } | null;
      if (!response.ok) {
        throw new Error(json?.error || 'Не удалось сохранить идею в контент-план');
      }
      setSavedTakeawayKeys((prev) => ({ ...prev, [key]: true }));
      if (typeof window !== 'undefined' && json?.draft) {
        window.dispatchEvent(new CustomEvent('tgmon:draft-saved', { detail: json.draft }));
      }
    } catch (err) {
      setTakeawayError(err instanceof Error ? err.message : 'Ошибка сохранения в контент-план');
    } finally {
      setSavingTakeawayKey((curr) => (curr === key ? null : curr));
    }
  }

  const materials = anatomy?.posts.map(post => ({
    id: post.id, channelTitle: post.channel.title, excerpt: (post.text ?? '').slice(0, 140),
  }));
  const hasTextToAnalyze = Boolean(anatomy?.posts.some((post) => Boolean(post.text?.trim())));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/70 backdrop-blur-sm"
      onClick={closeAnalysis}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Точечный разбор публикаций"
        className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-700 bg-slate-950 shadow-2xl overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border bg-slate-900/70">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <span>Точечный разбор публикаций ({activeAnalysisPostIds.length})</span>
              <HelpPopover sectionId="post-analysis" />
            </h2>
            <p className="text-xs text-slate-400">
              Сравнение с 30-дневной нормой канала, динамика LTV/импульса и AI-разбор механики
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openStudioWithBrief({ referencePostIds: activeAnalysisPostIds, materials })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-accent/50 bg-accent/15 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/25 transition-colors"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>Создать черновик в Студии</span>
            </button>
            <button
              type="button"
              onClick={closeAnalysis}
              aria-label="Закрыть окно разбора"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {loading ? (
            <div className="space-y-3" aria-label="Загрузка анатомии публикаций">
              <div className="h-28 animate-pulse rounded-xl border border-border bg-surface" />
              <div className="h-44 animate-pulse rounded-xl border border-border bg-surface" />
            </div>
          ) : error ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300 flex items-center justify-between gap-3"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadAnatomy(activeAnalysisPostIds)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500/20"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Повторить
              </button>
            </div>
          ) : anatomy ? (
            <>
              {anatomy.myChannelGuidance && (
                <div className="rounded-xl border border-accent/30 bg-accent/10 px-4 py-3 text-xs sm:text-sm text-slate-200">
                  <strong className="text-accent">Ориентир «Моего канала»:</strong>{' '}
                  {anatomy.myChannelGuidance.summaryText}
                </div>
              )}

              <section aria-label="Сравнение с нормой канала" className="space-y-3">
                <h3 className="text-sm font-bold text-white">
                  1. Сравнение с 30-дневной нормой канала
                </h3>
                <div
                  className={`grid gap-3 ${anatomy.posts.length > 1 ? 'md:grid-cols-2' : 'grid-cols-1'}`}
                >
                  {anatomy.posts.map((post) => {
                    const telegramUrl = buildTelegramPostUrl({
                      channelUsername: post.channel.username,
                      messageId: post.messageId,
                    });
                    return (
                      <article
                        key={post.id}
                        className="rounded-xl border border-border bg-surface p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/channel/${post.channel.id}`}
                                className="text-sm font-bold text-white hover:text-accent"
                              >
                                {post.channel.title}
                              </Link>
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-300">
                                #{post.id}
                              </span>
                              {post.isAd && (
                                <span className="rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-bold text-orange-300">
                                  Реклама
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-400">
                              {new Date(post.publishedAt).toLocaleString('ru-RU')}
                            </p>
                          </div>

                          {telegramUrl && (
                            <a
                              href={telegramUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-accent hover:underline shrink-0"
                            >
                              <span>Telegram</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div className="rounded-lg border border-border/70 bg-slate-900/70 p-2">
                            <div className="text-[11px] text-slate-400">Просмотры</div>
                            <div className="font-mono font-bold text-white">
                              {post.metrics.views !== null ? formatNumber(post.metrics.views) : 'н/д'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {post.baseline.status === 'ready'
                                ? `${formatMultiplier(post.baseline.viewsMultiplier)} к медиане`
                                : 'мало базы (<5)'}
                            </div>
                          </div>

                          <div className="rounded-lg border border-border/70 bg-slate-900/70 p-2">
                            <div className="text-[11px] text-slate-400">ERR</div>
                            <div className="font-mono font-bold text-white">
                              {formatPercent(post.metrics.err, false, 2)}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {post.baseline.status === 'ready'
                                ? `дельта ${formatDelta(post.baseline.errDelta)}`
                                : 'нет медианы'}
                            </div>
                          </div>

                          <div className="rounded-lg border border-border/70 bg-slate-900/70 p-2">
                            <div className="text-[11px] text-slate-400">ER</div>
                            <div className="font-mono font-bold text-white">
                              {formatPercent(post.metrics.er, false, 2)}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {post.baseline.status === 'ready'
                                ? `дельта ${formatDelta(post.baseline.erDelta)}`
                                : 'нет медианы'}
                            </div>
                          </div>

                          <div className="rounded-lg border border-border/70 bg-slate-900/70 p-2">
                            <div className="text-[11px] text-slate-400">Репосты / 1000</div>
                            <div className="font-mono font-bold text-white">
                              {post.baseline.forwardRatePer1k !== null
                                ? post.baseline.forwardRatePer1k.toFixed(1)
                                : 'н/д'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {post.baseline.status === 'ready' &&
                              post.baseline.medianForwardRatePer1k !== null
                                ? `медиана ${post.baseline.medianForwardRatePer1k.toFixed(1)}`
                                : `всего ${post.metrics.forwards ?? 'н/д'}`}
                            </div>
                          </div>
                        </div>

                        {post.metrics.topReactions.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-slate-400">Топ реакций:</span>
                            {post.metrics.topReactions.map((item) => (
                              <span
                                key={item.emoji}
                                className="rounded bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200"
                              >
                                {item.emoji} {formatNumber(item.count)}
                              </span>
                            ))}
                          </div>
                        )}

                        {post.myChannelFit && (
                          <p className="text-[11px] text-sky-200/90 rounded-lg border border-sky-500/25 bg-sky-500/10 px-2.5 py-1.5">
                            {post.myChannelFit.note}
                          </p>
                        )}

                        <DataEvidenceDetails
                          evidence={post.baseline.evidence}
                          fallback={post.baseline.status === 'insufficient'}
                        />
                      </article>
                    );
                  })}
                </div>
              </section>

              {activeImpulsePost && (
                <section aria-label="Динамика LTV и почасовой импульс" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-white">
                      2. Кривая набора охвата (LTV) и почасовой импульс (48ч)
                    </h3>
                    {anatomy.posts.length > 1 && (
                      <div className="flex flex-wrap gap-1.5">
                        {anatomy.posts.map((post) => (
                          <button
                            key={post.id}
                            type="button"
                            onClick={() => setActiveImpulsePostId(post.id)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                              activeImpulsePost.id === post.id
                                ? 'border-accent bg-accent/15 text-accent'
                                : 'border-border bg-slate-900 text-slate-300 hover:text-white'
                            }`}
                          >
                            {post.channel.title} (#{post.id})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="rounded-xl border border-border bg-surface p-4 space-y-2.5">
                      <p className="text-xs font-semibold text-slate-200">
                        Контрольные точки просмотров (до 72ч)
                      </p>
                      {activeImpulsePost.ltvCurve.length === 0 ? (
                        <p className="text-xs text-slate-400">
                          Почасовые снепшоты охвата для этого поста не накоплены.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {activeImpulsePost.ltvCurve.map((point) => (
                            <div
                              key={point.ageHours}
                              className="rounded-lg border border-border/80 bg-slate-900/70 px-3 py-2 text-xs"
                            >
                              <div className="font-mono text-accent font-semibold">
                                {point.label}
                              </div>
                              <div className="font-mono text-white font-bold">
                                {formatNumber(point.views)}
                              </div>
                              {point.shareOfCurrentPercent !== null && (
                                <div className="text-[10px] text-slate-400">
                                  {point.shareOfCurrentPercent}% от текущего
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-border bg-surface p-4 space-y-2">
                      <p className="text-xs font-semibold text-slate-200">
                        Импульс реакций и пересылок по часам от публикации
                      </p>
                      {!activeImpulsePost.hasHourlyImpulseData ? (
                        <p className="text-xs text-slate-400">
                          Почасовые данные отклика за первые 48 часов для этой публикации отсутствуют.
                        </p>
                      ) : (
                        <div className="h-48 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={activeImpulsePost.hourlyImpulse}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                              <XAxis
                                dataKey="hourOffset"
                                tick={{ fill: '#94a3b8', fontSize: 10 }}
                                tickFormatter={(value) => `${value}ч`}
                              />
                              <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} />
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: '#0f172a',
                                  borderColor: '#334155',
                                  borderRadius: '3px',
                                  fontSize: '12px',
                                }}
                              />
                              <Bar
                                dataKey="reactionsAdded"
                                name="Реакции"
                                fill="#38bdf8"
                                radius={[3, 3, 0, 0]}
                              />
                              <Bar
                                dataKey="forwardsAdded"
                                name="Пересылки"
                                fill="#34d399"
                                radius={[3, 3, 0, 0]}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              )}

              <section aria-label="Анатомия текста и структуры" className="space-y-3">
                <h3 className="text-sm font-bold text-white">
                  3. Анатомия текста и соответствие лимитам Telegram
                </h3>
                <div className="space-y-2.5">
                  {anatomy.posts.map((post) => (
                    <div
                      key={`anat-${post.id}`}
                      className="rounded-xl border border-border bg-surface p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-white">
                          {post.channel.title} (#{post.id}) - {post.textAnatomy.bucketLabel}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                          <span className="rounded bg-slate-900 px-2 py-0.5 text-slate-200">
                            {formatNumber(post.textAnatomy.utf16Length)} UTF-16
                          </span>
                          <span className="rounded bg-slate-900 px-2 py-0.5 text-slate-300">
                            {post.textAnatomy.paragraphsCount} абз. (ср.{' '}
                            {post.textAnatomy.avgParagraphLength} зн.)
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 ${
                              post.textAnatomy.fitsMediaCaption1024
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {post.textAnatomy.fitsMediaCaption1024
                              ? '<=1024 (подпись к медиа)'
                              : '>1024 (только текст)'}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 ${
                              post.textAnatomy.fitsTextMessage4096
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {post.textAnatomy.fitsTextMessage4096
                              ? '<=4096 (лимит Telegram)'
                              : '>4096 (превышение лимита)'}
                          </span>
                        </div>
                      </div>

                      {post.textAnatomy.signals.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {post.textAnatomy.signals.map((sig) => (
                            <span
                              key={sig}
                              className="rounded-lg border border-border bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200"
                            >
                              {POST_EXTENDED_SIGNAL_LABELS[sig]}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400">
                          Явные структурные маркеры зачина/форматирования не обнаружены.
                        </p>
                      )}

                      <details className="rounded-lg border border-border/70 bg-slate-900/50 px-3 py-2 text-xs">
                        <summary className="cursor-pointer font-medium text-slate-300 hover:text-white">
                          Показать исходный текст публикации
                        </summary>
                        <p className="mt-2 whitespace-pre-wrap text-slate-200 leading-relaxed">
                          {post.text || 'Текст публикации недоступен.'}
                        </p>
                      </details>
                    </div>
                  ))}
                </div>
              </section>

              <section aria-label="AI-разбор публикаций" className="space-y-3 pt-2 border-t border-border">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-accent" />
                      <span>4. Глубокий AI-разбор механики</span>
                    </h3>
                    <p className="text-xs text-slate-400">
                      Расходует лимит AI только по вашему запуску. Отчёт сохраняется в /reports только по нажатию кнопки.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={aiLoading || !hasTextToAnalyze}
                    onClick={() => void handleRunAi()}
                    className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-bold text-slate-950 hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    {aiLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Анализирую...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>{aiPayload ? 'Повторить AI-разбор' : 'Запустить AI-разбор'}</span>
                      </>
                    )}
                  </button>
                </div>

                {!hasTextToAnalyze && (
                  <p className="text-xs text-amber-300">
                    Выбранные посты не содержат текста - AI-разбор недоступен для медиа без подписи.
                  </p>
                )}

                {aiError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{aiError}</span>
                  </div>
                )}

                {takeawayError && (
                  <p role="alert" className="text-xs text-rose-400">
                    {takeawayError}
                  </p>
                )}

                {aiPayload && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {savedReportId ? (
                          <Link
                            href={`/reports/${savedReportId}`}
                            onClick={closeAnalysis}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Сохранено в архив · Открыть отчёт #{savedReportId}</span>
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={savingArchive || !aiPayload.operationId}
                            onClick={() => void handleSaveToArchive()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/20 disabled:opacity-50"
                          >
                            {savingArchive ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Save className="w-3.5 h-3.5" />
                            )}
                            <span>Сохранить в архив отчётов</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            downloadMarkdown(
                              aiPostAnalysisToMarkdown(aiPayload.analysis, aiPayload.meta),
                              `post-analysis-${activeAnalysisPostIds.join('-')}.md`,
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Скачать .md</span>
                        </button>
                      </div>

                      {archiveError && (
                        <span role="alert" className="text-xs text-rose-400">
                          {archiveError}
                        </span>
                      )}
                    </div>

                    <AIPostAnalysisReport
                      data={aiPayload.analysis}
                      meta={aiPayload.meta}
                      renderTakeawayActions={(takeaway, idx) => {
                        const key = `${takeaway.referencePostId}-${idx}`;
                        const isSaved = Boolean(savedTakeawayKeys[key]);
                        const isBusy = savingTakeawayKey === key;
                        return (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleCopyTakeaway(takeaway, key)}
                              className="inline-flex items-center gap-1 rounded-lg border border-border bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                            >
                              {copiedKey === key ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>{copiedKey === key ? 'Скопировано' : 'Скопировать'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                openStudioWithBrief({
                                  initialTitle: takeaway.headline,
                                  initialDraftText: buildTakeawayDraftText(takeaway),
                                  initialTopic: takeaway.headline,
                                  initialThesis: takeaway.hook,
                                  materials,
                                  referencePostIds:
                                    activeAnalysisPostIds ?? [takeaway.referencePostId],
                                  sourceAnalysisId: savedReportId,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-accent/50 bg-accent/15 px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-accent/25 transition-colors"
                            >
                              <Wand2 className="w-3 h-3" />
                              <span>В Студию</span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSendToContentPlan(takeaway, key)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                                isSaved
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                                  : 'border-accent/40 bg-accent/10 text-accent hover:bg-accent/20'
                              }`}
                            >
                              <BookmarkCheck className="w-3 h-3" />
                              <span>{isSaved ? 'В контент-плане' : 'В контент-план'}</span>
                            </button>
                          </div>
                        );
                      }}
                    />
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
