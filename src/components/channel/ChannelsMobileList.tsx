import React from 'react';
import Link from 'next/link';
import { Crown, Star, ExternalLink } from 'lucide-react';
import { ChannelMetrics } from '@/lib/types';
import { DeltaBadge } from '../DeltaBadge';
import { StatusBadge } from '../StatusBadge';
import { RiskBadge } from '../RiskBadge';
import { TrendCell } from './cells/TrendCell';
import { CitationIndexCell } from './cells/CitationIndexCell';
import { MetricCell, getMetricReason, AdShareCell } from './cells/MetricCell';
import { ChannelTagsEditor } from './ChannelTagsEditor';
import { formatNumber } from '@/lib/utils';

interface ChannelsMobileListProps {
  channels: ChannelMetrics[];
  localFavorites: Record<number, boolean>;
  onToggleFavorite: (e: React.MouseEvent, channelId: number, currentFav: boolean) => void;
  availableTags?: string[];
  onTagsChange?: (channelId: number, nextTags: string[]) => void;
  selectionMode?: boolean;
  selectedIds?: ReadonlySet<number>;
  onToggleSelect?: (channelId: number) => void;
}

export function ChannelsMobileList({
  channels,
  localFavorites,
  onToggleFavorite,
  availableTags = [],
  onTagsChange,
  selectionMode = false,
  selectedIds,
  onToggleSelect,
}: ChannelsMobileListProps) {
  return (
    <div className="block md:hidden space-y-3">
      {channels.map((channel) => {
        const isMineRow = channel.isMine;
        return (
          <div
            key={channel.id}
            className={`p-4 rounded-2xl border ${
              isMineRow
                ? 'bg-accent/[0.07] border-accent/40 shadow-sm'
                : 'bg-surface border-border'
            }`}
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <div className="flex items-center gap-1.5">
                  {selectionMode && (
                    <input
                      type="checkbox"
                      checked={selectedIds?.has(channel.id) ?? false}
                      onChange={() => onToggleSelect?.(channel.id)}
                      aria-label={`Выбрать канал ${channel.title}`}
                      className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-accent focus:ring-accent cursor-pointer shrink-0 mr-1"
                    />
                  )}
                  {isMineRow && <Crown className="w-3.5 h-3.5 text-accent" />}
                  {!isMineRow && (
                    <button
                      type="button"
                      aria-label={(localFavorites[channel.id] ?? channel.isFavorite) ? 'Убрать из избранного' : 'Добавить в избранное'}
                      aria-pressed={Boolean(localFavorites[channel.id] ?? channel.isFavorite)}
                      onClick={(e) => onToggleFavorite(e, channel.id, localFavorites[channel.id] ?? channel.isFavorite)}
                      className={`flex-shrink-0 transition-colors p-1.5 -m-1 rounded-lg ${
                        (localFavorites[channel.id] ?? channel.isFavorite)
                          ? 'text-yellow-500 hover:text-yellow-400'
                          : 'text-slate-600 hover:text-yellow-500'
                      }`}
                    >
                      <Star className={`w-4 h-4 ${(localFavorites[channel.id] ?? channel.isFavorite) ? 'fill-yellow-500' : ''}`} />
                    </button>
                  )}
                  <Link
                    href={`/channel/${channel.id}`}
                    className="font-bold text-white text-sm hover:text-accent truncate max-w-[200px]"
                  >
                    {channel.title}
                  </Link>
                </div>
                {channel.username && (
                  <a
                    href={`https://t.me/${channel.username}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-slate-400 font-mono inline-flex items-center gap-1 mt-0.5"
                  >
                    @{channel.username}
                    <ExternalLink className="w-3 h-3 opacity-60" />
                  </a>
                )}
                <div className="mt-1.5">
                  <ChannelTagsEditor
                    channelId={channel.id}
                    tags={channel.tags ?? []}
                    availableTags={availableTags}
                    compact
                    onTagsChange={onTagsChange}
                  />
                </div>
              </div>

              <div className="text-right">
                <div className="flex items-center justify-end gap-4">
                  <div className="text-right">
                    <div className="text-base font-extrabold font-mono text-emerald-400 tabular-nums">
                      <MetricCell 
                        value={channel.lastPostViews} 
                        formattedValue={channel.lastPostViews !== null ? formatNumber(channel.lastPostViews) : undefined} 
                        {...getMetricReason('lastFact', channel)} 
                      />
                    </div>
                    <div className="text-[10px] text-slate-400">Last Fact</div>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-extrabold font-mono text-white tabular-nums">
                      {formatNumber(channel.currentMembers)}
                    </div>
                    <div className="text-[10px] text-slate-400">подписчиков</div>
                  </div>
                </div>
                {channel.sparkline7d && channel.sparkline7d.length > 1 && (
                  <div className="ml-auto mt-1 flex justify-end">
                    <TrendCell sparkline={channel.sparkline7d} deltaAbs={channel.delta7d.abs} />
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-6 gap-1.5 pt-3 border-t border-border/60 text-center">
              <div className="bg-slate-900/60 p-1.5 rounded-lg flex flex-col justify-center">
                <div className="text-[9px] text-slate-400 mb-0.5">Δ 7д</div>
                <DeltaBadge abs={channel.delta7d.abs} percent={channel.delta7d.percent} coverageDays={channel.delta7d.coverageDays} nominalDays={7} size="sm" />
              </div>
              <div className="bg-slate-900/60 p-1.5 rounded-lg flex flex-col justify-center">
                <div className="text-[9px] text-slate-400 mb-0.5">Просм.</div>
                <div className="text-[11px] font-mono font-semibold text-white leading-tight">
                  <MetricCell 
                    value={channel.avgViews7d} 
                    formattedValue={channel.avgViews7d !== null ? formatNumber(channel.avgViews7d) : undefined} 
                    {...getMetricReason('views7d', channel)} 
                  />
                </div>
              </div>
              <div className="bg-slate-900/60 p-1.5 rounded-lg flex flex-col justify-center">
                <div className="text-[9px] text-slate-400 mb-0.5">VR</div>
                <div className="text-[11px] font-mono font-semibold text-white leading-tight">
                  <MetricCell value={channel.vr7d} suffix="%" {...getMetricReason('vr7d', channel)} />
                </div>
              </div>
              <div className="bg-slate-900/60 p-1.5 rounded-lg flex flex-col justify-center">
                <div className="text-[9px] text-slate-400 mb-0.5">Ad Load</div>
                <AdShareCell adShare={channel.adShare7d} variant="mobile" />
              </div>
              <div className="bg-slate-900/60 p-1.5 rounded-lg flex flex-col justify-center">
                <div className="text-[9px] text-slate-400 mb-0.5">ER</div>
                <div className="text-[11px] font-mono font-semibold text-white leading-tight">
                  <MetricCell value={channel.er7d} suffix="%" {...getMetricReason('er7d', channel)} />
                </div>
              </div>
              {channel.type === 'group' ? (
                <div className="bg-slate-900/60 p-1.5 rounded-lg flex flex-col justify-center" title="Comments Rate: ответы / подписчики">
                  <div className="text-[9px] text-slate-400 mb-0.5">CR</div>
                  <div className="text-[11px] font-mono font-semibold text-white leading-tight">
                    <MetricCell value={channel.cr7d} suffix="%" />
                  </div>
                </div>
              ) : (
                <div className="bg-slate-900/60 p-1.5 rounded-lg flex flex-col justify-center">
                  <div className="text-[9px] text-slate-400 mb-0.5">ERR</div>
                  <div className="text-[11px] font-mono font-semibold text-white leading-tight">
                    <MetricCell value={channel.err7d} suffix="%" {...getMetricReason('err7d', channel)} />
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 mt-3 border-t border-border/60 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <StatusBadge
                  status={channel.status}
                  lastCollectedAt={channel.lastCollectedAt}
                  lastError={channel.lastError}
                />
                <StatusBadge
                  variant="activity"
                  activityStatus={channel.activityStatus}
                  lastPostAt={channel.lastPostAt}
                />
                <RiskBadge lastCollectedAt={channel?.lastCollectedAt} collectionStatus={channel?.status} coverage={channel?.fraudCoverage} score={channel.fraudScore} signals={channel.fraudSignals} />
              </div>
              <div className="flex items-center gap-2.5">
                <CitationIndexCell channel={channel} variant="mobile" />
                <Link
                  href={`/channel/${channel.id}`}
                  className="px-2.5 py-1 rounded bg-slate-800 text-slate-200 text-[11px]"
                >
                  График
                </Link>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
