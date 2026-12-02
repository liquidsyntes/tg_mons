'use client';

import React from 'react';
import { Lightbulb, Quote, Sparkles, TrendingUp, AlertTriangle } from 'lucide-react';
import type {
  PostAnalysisAiResult,
  PostAnalysisAiTakeaway,
  PostAnalysisReportMeta,
  PostAnalysisSavedPayload,
} from '@/lib/types';

function isSavedWrapper(
  value: PostAnalysisSavedPayload | PostAnalysisAiResult,
): value is PostAnalysisSavedPayload {
  return 'analysis' in value && 'meta' in value;
}

export interface AIPostAnalysisReportProps {
  data: PostAnalysisSavedPayload | PostAnalysisAiResult;
  meta?: PostAnalysisReportMeta | null;
  renderTakeawayActions?: (takeaway: PostAnalysisAiTakeaway, index: number) => React.ReactNode;
}

export function AIPostAnalysisReport({
  data,
  meta,
  renderTakeawayActions,
}: AIPostAnalysisReportProps) {
  const analysis = isSavedWrapper(data) ? data.analysis : data;
  const resolvedMeta = isSavedWrapper(data) ? data.meta : meta ?? null;

  return (
    <div className="space-y-5 text-slate-100">
      <div className="rounded-2xl border border-accent/30 bg-accent/10 p-4 sm:p-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent">
            <Sparkles className="w-4 h-4" />
            <span>Редакционный вердикт</span>
          </div>
          {resolvedMeta && resolvedMeta.channelTitles.length > 0 && (
            <span className="text-xs text-slate-300">
              Каналы: {resolvedMeta.channelTitles.join(', ')}
            </span>
          )}
        </div>
        <p className="text-sm sm:text-base font-semibold text-white leading-relaxed">
          {analysis.verdict}
        </p>
        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
          {analysis.performanceSummary}
        </p>
      </div>

      {analysis.comparativeSynthesis && (
        <div className="rounded-2xl border border-violet-500/30 bg-violet-500/10 p-4 sm:p-5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-violet-200 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-violet-300" />
              <span>Сравнительный синтез подборки</span>
            </h3>
            {analysis.comparativeSynthesis.leaderPostId !== null && (
              <span className="rounded-lg border border-violet-400/40 bg-slate-900/70 px-2 py-0.5 text-[11px] font-mono text-violet-200">
                Лидер: пост #{analysis.comparativeSynthesis.leaderPostId}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
            <strong className="text-white">Общий паттерн:</strong>{' '}
            {analysis.comparativeSynthesis.sharedPattern}
          </p>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
            <strong className="text-white">За счёт чего сработал лидер:</strong>{' '}
            {analysis.comparativeSynthesis.keyDifference}
          </p>
        </div>
      )}

      <div className="space-y-3">
        <h3 className="text-sm font-bold text-white">Разбор механики по постам</h3>
        <div className="grid gap-3 md:grid-cols-2">
          {analysis.postBreakdowns.map((item) => (
            <article
              key={item.postId}
              className="rounded-xl border border-border bg-slate-900/70 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
                <span className="text-xs font-mono font-semibold text-accent">
                  Пост #{item.postId}
                </span>
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Механика хука
                </p>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {item.hookMechanism}
                </p>
              </div>

              {item.quote && (
                <blockquote className="rounded-lg border-l-2 border-accent bg-slate-950/70 px-3 py-2 text-xs italic text-slate-300 flex items-start gap-2">
                  <Quote className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
                  <span>«{item.quote}»</span>
                </blockquote>
              )}

              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Удержание и структура
                </p>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  {item.structureFlow}
                </p>
              </div>

              {item.triggers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {item.triggers.map((trigger, idx) => (
                    <span
                      key={`${item.postId}-tr-${idx}`}
                      className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-200"
                    >
                      {trigger}
                    </span>
                  ))}
                </div>
              )}

              {item.weaknesses.length > 0 && (
                <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-2.5 space-y-1">
                  <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-300">
                    <AlertTriangle className="w-3 h-3" />
                    <span>Слабые места и риски</span>
                  </p>
                  <ul className="list-disc pl-4 text-xs text-rose-100/90 space-y-0.5">
                    {item.weaknesses.map((weakness, idx) => (
                      <li key={`${item.postId}-wk-${idx}`}>{weakness}</li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Lightbulb className="w-4 h-4 text-amber-400" />
          <span>Что забрать в свой канал</span>
        </h3>
        <div className="grid gap-3 md:grid-cols-3">
          {analysis.takeaways.map((takeaway, idx) => (
            <article
              key={`${takeaway.referencePostId}-${idx}`}
              className="rounded-xl border border-border bg-surface p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                    {takeaway.format}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    Опора: #{takeaway.referencePostId}
                  </span>
                </div>
                <h4 className="text-sm font-bold text-white leading-snug">
                  {takeaway.headline}
                </h4>
                <div className="rounded-lg border border-border/70 bg-slate-900/70 p-2.5 text-xs text-slate-200">
                  <span className="block text-[10px] font-semibold uppercase text-accent mb-1">
                    Заход (хук)
                  </span>
                  {takeaway.hook}
                </div>
                <p className="text-xs text-slate-300 whitespace-pre-line leading-relaxed">
                  {takeaway.outline}
                </p>
              </div>
              {renderTakeawayActions && (
                <div className="pt-2 border-t border-border/60">
                  {renderTakeawayActions(takeaway, idx)}
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
