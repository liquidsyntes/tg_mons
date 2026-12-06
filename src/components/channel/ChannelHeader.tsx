'use client';

import Link from 'next/link';
import { ArrowLeft, Crown, ExternalLink, AlertTriangle, FolderInput } from 'lucide-react';
import { type AdPriceResult, type ChannelMetrics, type ChannelDetailStats } from '@/lib/types';
import { SummaryMetric, GrowthMetric } from '@/components/SummaryMetric';
import { StatusBadge } from '@/components/StatusBadge';
import { RiskBadge, getFraudSignalLabel } from '@/components/RiskBadge';
import { runFraudAudit } from '@/lib/fraudDetector';
import { ExportPdfButton } from '@/components/ExportPdfButton';
import { ExportMenu } from '@/components/ExportMenu';
import { ExportWrappedButton } from '@/components/channel/ExportWrappedButton';
import { ChannelTagsEditor } from '@/components/channel/ChannelTagsEditor';
import { HelpPopover } from '@/components/help/HelpPopover';
import { formatNumber } from '@/lib/utils';
import { useNiche } from '@/components/niches/NicheContext';
import { TransferChannelsModal } from '@/components/niches/TransferChannelsModal';

export const CHANNEL_DETAIL_SECTIONS = [
  { id: 'section-overview', label: 'Обзор' },
  { id: 'section-ads', label: 'Реклама' },
  { id: 'section-charts', label: 'Графики и метрики' },
  { id: 'section-ai', label: 'AI-отчёты' },
  { id: 'section-network', label: 'Сеть и LTV' },
  { id: 'section-posts', label: 'Публикации' },
] as const;

interface ChannelHeaderProps {
  channel: ChannelMetrics;
  period: '24h' | '7d' | '30d';
  onPeriodChange: (period: '24h' | '7d' | '30d') => void;
  onMineChanged: () => Promise<void>;
  onMovedAway?: () => void;
  priceRevision?: number;
  stats?: ChannelDetailStats | null;
}

import { useEffect, useState } from 'react';

export function ChannelHeader({ channel, period, onPeriodChange, onMineChanged, onMovedAway, priceRevision = 0, stats }: ChannelHeaderProps) {
  const { activeNiche } = useNiche();
  const [adPrice, setAdPrice] = useState<AdPriceResult | null>(null);
  const [savingMine, setSavingMine] = useState(false);
  const [mineError, setMineError] = useState<string | null>(null);
  const [isTransferOpen, setIsTransferOpen] = useState(false);

  const markAsMine = async () => {
    setSavingMine(true);
    setMineError(null);
    try {
      const response = await fetch(`/api/channels/${channel.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isMine: true }),
      });
      if (!response.ok) throw new Error('Не удалось назначить канал');
      await onMineChanged();
    } catch (error) {
      setMineError(error instanceof Error ? error.message : 'Не удалось назначить канал');
    } finally {
      setSavingMine(false);
    }
  };

  useEffect(() => {
    if (channel?.id) {
      fetch(`/api/channels/${channel.id}/ad-price`)
        .then(res => res.json())
        .then(data => {
          if (data && !data.error) {
            setAdPrice(data);
          } else {
            setAdPrice({
              estimatedPricePerPost: null,
              cpm: 0,
              confidence: 'low',
              averageAdReach: null,
              averageReachCurve: [],
              priceSource: 'niche_estimate',
              customAdPriceUah: null,
              customCpmUah: null,
            });
          }
        })
        .catch(err => {
          console.error('Failed to load ad price', err);
          setAdPrice({
            estimatedPricePerPost: null,
            cpm: 0,
            confidence: 'low',
            averageAdReach: null,
            averageReachCurve: [],
            priceSource: 'niche_estimate',
            customAdPriceUah: null,
            customCpmUah: null,
          });
        });
    }
  }, [channel?.id, priceRevision]);

  const fraudAudit = (channel && (channel.fraudScore == null || !channel.fraudSignals)) ? runFraudAudit(channel) : null;
  const fraudScore = channel?.fraudScore ?? fraudAudit?.fraudScore ?? 0;
  const fraudSignals = channel?.fraudSignals ?? fraudAudit?.signals ?? [];
  return (
    <>
      {/* Top Bar */}
      <div className="border-b border-border bg-surface/80 backdrop-blur sticky top-16 z-20">
        <div className="site-shell mx-auto px-3 sm:px-6 lg:px-8 min-h-16 py-3 gap-3 flex flex-wrap items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Назад ко всем каналам</span>
          </Link>

          {/* Period selector */}
          <div className="flex items-center p-1 rounded-xl bg-slate-900 border border-border">
            {(['24h', '7d', '30d'] as const).map((p) => (
              <button
                key={p}
                onClick={() => onPeriodChange(p)}
                aria-pressed={period === p}
                className={`px-3 py-1 text-xs font-mono font-medium rounded-lg transition-all ${
                  period === p
                    ? 'bg-accent text-slate-950 font-bold shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {p === '24h' ? '24ч' : p === '7d' ? '7 дней' : '30 дней'}
              </button>
            ))}
          </div>
        </div>

        <nav
          aria-label="Разделы анализа канала"
          data-pdf-hide
          className="site-shell mx-auto px-3 sm:px-6 lg:px-8 pb-2.5 pt-1 border-t border-border/50 overflow-x-auto"
        >
          <div className="flex items-center gap-1.5 min-w-max">
            {CHANNEL_DETAIL_SECTIONS.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap text-slate-300 hover:text-white hover:bg-slate-800 border border-transparent hover:border-border transition-colors"
              >
                {section.label}
              </a>
            ))}
          </div>
        </nav>
      </div>

      {/* Channel Hero */}
      <div id="section-overview" className="scroll-mt-36 bg-surface border border-border rounded-2xl p-6 relative overflow-hidden shadow-sm">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-6 lg:gap-x-10">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {channel.isMine && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs bg-accent/20 text-accent font-semibold border border-accent/30">
                  <Crown className="w-3.5 h-3.5" />
                  Мой канал
                </span>
              )}
              {!channel.isMine && (
                <button type="button" data-pdf-hide disabled={savingMine} onClick={() => void markAsMine()} className="inline-flex items-center gap-1 rounded-lg border border-accent/30 px-2.5 py-0.5 text-xs font-semibold text-accent hover:bg-accent/10 disabled:opacity-50">
                  <Crown className="h-3.5 w-3.5" /> {savingMine ? 'Сохранение...' : 'Назначить моим каналом'}
                </button>
              )}
              {activeNiche && (
                <button
                  type="button"
                  data-pdf-hide
                  onClick={() => setIsTransferOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-slate-900/80 hover:border-accent px-2.5 py-0.5 text-xs font-semibold text-slate-200 hover:text-white transition-colors"
                >
                  <FolderInput className="h-3.5 w-3.5 text-accent" />
                  <span>В другую нишу</span>
                </button>
              )}
              {mineError && <span role="alert" className="text-xs text-rose-400">{mineError}</span>}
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
              <RiskBadge lastCollectedAt={channel?.lastCollectedAt} collectionStatus={channel?.status} coverage={channel?.fraudCoverage} score={fraudScore} signals={fraudSignals} />
              <HelpPopover sectionId="antifraud-score" />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                {channel.title}
              </h1>
              <HelpPopover sectionId="channel-overview" />
            </div>

            {channel.username && (
              <a
                href={`https://t.me/${channel.username}`}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-slate-400 hover:text-accent font-mono inline-flex items-center gap-1 transition-colors"
              >
                @{channel.username}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}

            <div className="pt-1">
              <ChannelTagsEditor
                channelId={channel.id}
                tags={channel.tags ?? []}
              />
            </div>

            {fraudSignals.length > 0 && (
              <div
                data-testid="channel-fraud-signals"
                className="pt-1.5 flex flex-wrap items-center gap-1.5"
              >
                {fraudSignals.map((sig, idx) => {
                  const text =
                    sig.reason ||
                    getFraudSignalLabel(sig.signalType) ||
                    sig.signalType ||
                    'Подозрительная активность';
                  return (
                    <span
                      key={`${sig.signalType}-${idx}`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] bg-rose-500/10 text-rose-300 border border-rose-500/25"
                    >
                      <AlertTriangle className="w-3 h-3 shrink-0 text-rose-400" />
                      <span>{text}</span>
                    </span>
                  );
                })}
                <HelpPopover sectionId="antifraud-heuristics" />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <div className="text-left lg:text-right border-r border-border/70 pr-6">
              <div className="text-3xl sm:text-4xl font-extrabold font-mono tabular-nums text-emerald-400">
                {channel.lastPostViews !== null ? formatNumber(channel.lastPostViews) : '–'}
              </div>
              <div className="text-xs text-slate-400 uppercase tracking-widest font-bold mt-1">Last Fact</div>
            </div>
            <div className="text-left lg:text-right">
              <div className="text-3xl sm:text-4xl font-extrabold text-white font-mono tabular-nums">
                {formatNumber(channel.currentMembers)}
              </div>
              <div className="text-xs text-slate-400">текущих подписчиков</div>
            </div>
          </div>
          <div className="flex flex-col items-start lg:items-stretch gap-2 lg:shrink-0">
            <div className="flex items-center gap-1.5">
              <ExportPdfButton
                reportContainerId="report-content"
                channelTitle={channel.title}
                period={period}
                channelId={channel.id}
                stats={stats}
                adPrice={adPrice}
              />
              <HelpPopover sectionId="channel-exports" align="right" />
            </div>
            <ExportMenu items={(['daily', 'snapshots', 'posts'] as const).flatMap(dataset => {
              const label = dataset === 'daily' ? 'Дневные метрики' : dataset === 'snapshots' ? 'Снимки аудитории' : 'Последние посты';
              return (['csv', 'json'] as const).map(format => ({
                label: `${label}, ${format.toUpperCase()}`,
                href: `/api/channels/${channel.id}/export?dataset=${dataset}&format=${format}`,
              }));
            })} />
            <ExportWrappedButton filename={`tgmon-wrapped-${channel.username || channel.id}.png`} />
          </div>
        </div>

        <div className="mt-6 pt-5 border-t border-border/70">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px overflow-hidden rounded-xl border border-border/70 bg-border/70">
            <GrowthMetric label="Динамика · 24ч" delta={channel.delta24h} nominalDays={1} />
            <GrowthMetric label="Динамика · 7д" delta={channel.delta7d} nominalDays={7} />
            <GrowthMetric label="Динамика · 30д" delta={channel.delta30d} nominalDays={30} />
            <SummaryMetric
              label="Посты · 30д"
              value={channel.posts30d}
              detail={`${channel.avgPostsPerDay}/д в среднем`}
            />
            <SummaryMetric
              label="Реклама · пост"
              title={`${adPrice?.priceSource === 'custom_price' ? 'Указанная вами цена поста' : 'Расчётная цена по охвату'}${adPrice?.cpm ? `; CPM ${adPrice.cpm} ₴` : ''}`}
              value={adPrice ? (
                adPrice.estimatedPricePerPost ? (
                  <span className={`inline-flex items-center gap-1 ${adPrice.priceSource === 'custom_price' || adPrice.confidence === 'high' ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {formatNumber(adPrice.estimatedPricePerPost)} ₴
                    {adPrice.priceSource !== 'custom_price' && adPrice.confidence === 'low' && <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-label="Мало данных для оценки" />}
                  </span>
                ) : 'н/д'
              ) : <span className="animate-pulse">...</span>}
              detail={!adPrice ? 'Загрузка оценки' : !adPrice.estimatedPricePerPost ? 'Недостаточно данных'
                : adPrice.priceSource === 'custom_price' ? 'Ваш прайс'
                : adPrice.priceSource === 'custom_cpm' ? 'Ваш CPM'
                : adPrice.confidence === 'low' ? 'Низкая уверенность' : 'Оценка за пост'}
            />
          </div>
        </div>
      </div>

      {activeNiche && (
        <TransferChannelsModal
          isOpen={isTransferOpen}
          channels={[{ id: channel.id, title: channel.title, username: channel.username, isMine: channel.isMine }]}
          onClose={() => setIsTransferOpen(false)}
          onStayInSourceAfterMove={onMovedAway}
        />
      )}
    </>
  );
}
