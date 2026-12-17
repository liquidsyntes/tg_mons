'use client';

import React, { useMemo, useState } from 'react';
import { BarChart2, Eye, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CompareParticipantStats,
  MultiChannelComparisonResult,
} from '@/lib/compare';
import { formatNumber } from '@/lib/utils';
import { getParticipantStyle } from './compareTheme';
import { HelpPopover } from '@/components/help/HelpPopover';

const TOOLTIP_CONTENT_STYLE: React.CSSProperties = {
  backgroundColor: '#1e293b',
  border: '1px solid #334155',
  borderRadius: '3px',
  fontSize: '12px',
};

const TOOLTIP_LABEL_STYLE: React.CSSProperties = { color: '#94a3b8' };
const LEGEND_WRAPPER_STYLE: React.CSSProperties = { fontSize: '12px', paddingTop: '10px' };

export type SubscriberScaleMode = 'absolute' | 'relative';

export interface CompareChartsSectionProps {
  participants: ReadonlyArray<CompareParticipantStats>;
  comparison: MultiChannelComparisonResult;
}

export function CompareChartsSection({
  participants,
  comparison,
}: CompareChartsSectionProps) {
  const [scaleMode, setScaleMode] = useState<SubscriberScaleMode>('absolute');

  const subscriberSeriesData = useMemo(() => {
    return comparison.subscriberSeries.map((point) => {
      const row: Record<string, string | number | null> = {
        time: point.time,
        fullTime: point.fullTime,
      };
      for (const participant of participants) {
        const id = participant.channel.id;
        row[`ch_${id}`] =
          scaleMode === 'relative'
            ? point.growthPctByChannel[id] ?? null
            : point.membersByChannel[id] ?? null;
      }
      return row;
    });
  }, [comparison, participants, scaleMode]);

  const postsSeriesData = useMemo(() => {
    return comparison.postsSeries.map((point) => {
      const row: Record<string, string | number> = { date: point.date };
      for (const participant of participants) {
        const id = participant.channel.id;
        row[`posts_${id}`] = point.postsByChannel[id] ?? 0;
        row[`views_${id}`] = point.viewsByChannel[id] ?? 0;
      }
      return row;
    });
  }, [comparison, participants]);

  const hasSubData = subscriberSeriesData.length > 0;
  const hasPostsData = postsSeriesData.length > 0;
  const isDualAxisAbsolute = scaleMode === 'absolute' && participants.length === 2;

  return (
    <>
      <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-accent" />
              <span>Динамика подписчиков</span>
              <HelpPopover sectionId="compare-charts" />
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {scaleMode === 'relative'
                ? 'Относительный рост в % от первой точки выбранного периода'
                : 'Наложение кривых аудитории сравниваемых каналов'}
            </p>
          </div>

          <div className="flex items-center p-1 rounded-xl bg-slate-900 border border-border" role="group" aria-label="Режим графика подписчиков">
            <button
              type="button"
              aria-pressed={scaleMode === 'absolute'}
              onClick={() => setScaleMode('absolute')}
              className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors ${
                scaleMode === 'absolute'
                  ? 'bg-accent text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Абсолютные значения
            </button>
            <button
              type="button"
              aria-pressed={scaleMode === 'relative'}
              onClick={() => setScaleMode('relative')}
              className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors ${
                scaleMode === 'relative'
                  ? 'bg-accent text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Относительный рост (%)
            </button>
          </div>
        </div>

        <div className="h-72 w-full">
          {hasSubData ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={subscriberSeriesData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="time" stroke="#64748b" fontSize={11} tickLine={false} />
                {isDualAxisAbsolute ? (
                  participants.map(({ channel }, index) => {
                    const side = index === 0 ? 'left' : 'right';
                    return (
                      <YAxis
                        key={side}
                        yAxisId={side}
                        orientation={side}
                        stroke={getParticipantStyle(index, channel.isBenchmark).stroke}
                        fontSize={11}
                        tickLine={false}
                        tickFormatter={(v) => formatNumber(v)}
                      />
                    );
                  })
                ) : (
                  <YAxis
                    yAxisId="shared"
                    stroke="#94a3b8"
                    fontSize={11}
                    tickLine={false}
                    tickFormatter={(v) =>
                      scaleMode === 'relative'
                        ? `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(1)}%`
                        : formatNumber(v)
                    }
                  />
                )}
                <Tooltip contentStyle={TOOLTIP_CONTENT_STYLE} labelStyle={TOOLTIP_LABEL_STYLE} />
                <Legend wrapperStyle={LEGEND_WRAPPER_STYLE} />
                {participants.map((participant, idx) => {
                  const style = getParticipantStyle(idx, participant.channel.isBenchmark);
                  return (
                    <Line
                      key={participant.channel.id}
                      yAxisId={isDualAxisAbsolute ? (idx === 0 ? 'left' : 'right') : 'shared'}
                      type="monotone"
                      dataKey={`ch_${participant.channel.id}`}
                      name={participant.channel.title}
                      stroke={style.stroke}
                      strokeWidth={participant.channel.isBenchmark ? 2 : 2.5}
                      strokeDasharray={participant.channel.isBenchmark ? '6 4' : undefined}
                      dot={false}
                      connectNulls
                    />
                  );
                })}
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              Нет данных для отображения
            </div>
          )}
        </div>
      </div>

      <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <BarChart2 className="w-4 h-4 text-accent" />
            Активность публикаций
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">Количество постов по дням</p>
        </div>

        <div className="h-64 w-full">
          {hasPostsData ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={postsSeriesData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="date" stroke="#64748b" fontSize={11} tickLine={false} />
                <YAxis stroke="#64748b" fontSize={11} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_CONTENT_STYLE} labelStyle={TOOLTIP_LABEL_STYLE} />
                <Legend wrapperStyle={LEGEND_WRAPPER_STYLE} />
                {participants.map((participant, idx) => {
                  const style = getParticipantStyle(idx, participant.channel.isBenchmark);
                  return (
                    <Bar
                      key={participant.channel.id}
                      dataKey={`posts_${participant.channel.id}`}
                      name={participant.channel.title}
                      fill={style.stroke}
                      radius={[3, 3, 0, 0]}
                    />
                  );
                })}
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              Нет данных для отображения
            </div>
          )}
        </div>
      </div>

      <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Eye className="w-4 h-4 text-accent" />
            Средние просмотры
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">Средние просмотры на пост по дням</p>
        </div>

        <div className="h-64 w-full">
          {hasPostsData ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={postsSeriesData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="date" stroke="#64748b" fontSize={11} tickLine={false} />
                <YAxis stroke="#64748b" fontSize={11} tickLine={false} tickFormatter={(v) => formatNumber(v)} />
                <Tooltip contentStyle={TOOLTIP_CONTENT_STYLE} labelStyle={TOOLTIP_LABEL_STYLE} />
                <Legend wrapperStyle={LEGEND_WRAPPER_STYLE} />
                {participants.map((participant, idx) => {
                  const style = getParticipantStyle(idx, participant.channel.isBenchmark);
                  return (
                    <Line
                      key={participant.channel.id}
                      type="monotone"
                      dataKey={`views_${participant.channel.id}`}
                      name={`${participant.channel.title} (просм.)`}
                      stroke={style.stroke}
                      strokeWidth={2}
                      strokeDasharray={participant.channel.isBenchmark ? '6 4' : undefined}
                      dot={{ r: 3 }}
                    />
                  );
                })}
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              Нет данных для отображения
            </div>
          )}
        </div>
      </div>
    </>
  );
}
