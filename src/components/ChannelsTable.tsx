'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Search, GitCompareArrows, Folder, FolderInput, Star } from 'lucide-react';
import { ChannelMetrics } from '@/lib/types';
import { serializeChannelsCsv, serializeChannelsJson, formatChannelTelegramUrl as formatTelegramUrl } from '@/lib/exportData';
import { ExportMenu } from './ExportMenu';
import { useChannelsData, FAVORITES_FOLDER_KEY } from './channel/useChannelsData';
import { ChannelsDesktopTable } from './channel/ChannelsDesktopTable';
import { ChannelsMobileList } from './channel/ChannelsMobileList';
import { HelpPopover } from './help/HelpPopover';
import { useNiche } from './niches/NicheContext';
import { TransferChannelsModal } from './niches/TransferChannelsModal';

interface ChannelsTableProps {
  channels: ChannelMetrics[];
  onChannelsChanged?: () => Promise<void> | void;
}

export function formatChannelTelegramUrl(username: string | null | undefined): string {
  return formatTelegramUrl(username);
}

export function buildChannelsExportCsv(channels: ChannelMetrics[]): string {
  return serializeChannelsCsv(channels, false);
}

export function ChannelsTable({ channels, onChannelsChanged }: ChannelsTableProps) {
  const { activeNiche } = useNiche();
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIdsList, setSelectedIdsList] = useState<number[]>([]);
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);

  const {
    searchQuery,
    setSearchQuery,
    folderFilter,
    setFolderFilter,
    tagSummaries,
    availableTags,
    favoritesCount,
    sortField,
    sortOrder,
    handleSort,
    localFavorites,
    toggleFavorite,
    updateChannelTags,
    processedChannels
  } = useChannelsData(channels);

  useEffect(() => {
    setSelectionMode(false);
    setSelectedIdsList([]);
    setIsTransferModalOpen(false);
  }, [activeNiche?.id]);

  const channelIdSet = useMemo(() => new Set(channels.map((item) => item.id)), [channels]);
  const selectedIds = useMemo(
    () => new Set(selectedIdsList.filter((id) => channelIdSet.has(id))),
    [selectedIdsList, channelIdSet],
  );

  const selectedChannelItems = useMemo(
    () =>
      channels
        .filter((item) => selectedIds.has(item.id))
        .map((item) => ({
          id: item.id,
          title: item.title,
          username: item.username,
          isMine: item.isMine,
        })),
    [channels, selectedIds],
  );

  const handleToggleSelect = (channelId: number) => {
    setSelectedIdsList((current) =>
      current.includes(channelId)
        ? current.filter((id) => id !== channelId)
        : [...current, channelId],
    );
  };

  const handleSelectVisible = () => {
    const visibleIds = processedChannels.map((item) => item.id);
    const allVisibleSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedIdsList((current) => current.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIdsList((current) => Array.from(new Set([...current, ...visibleIds])));
    }
  };

  const handleExport = (format: 'csv' | 'json') => {
    const content = format === 'csv' ? serializeChannelsCsv(processedChannels) : serializeChannelsJson(processedChannels);
    const blob = new Blob([content], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `tg-monitor-export-${new Date().toISOString().split('T')[0]}.${format}`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <div className="space-y-[6px]">
      <div className="bg-slate-800/40 border border-border rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-white tracking-tight">
              Сравнительный мониторинг каналов
            </h3>
            <HelpPopover sectionId="channels-table" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeNiche && (
              <button
                type="button"
                onClick={() => {
                  setSelectionMode((prev) => {
                    if (prev) setSelectedIdsList([]);
                    return !prev;
                  });
                }}
                aria-pressed={selectionMode}
                className={`inline-flex min-h-9 items-center justify-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                  selectionMode
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'bg-slate-800 border-border hover:border-accent hover:bg-slate-700 text-slate-200'
                }`}
              >
                <FolderInput className="w-3.5 h-3.5" />
                <span>{selectionMode ? 'Завершить отбор' : 'Распределить по нишам'}</span>
              </button>
            )}
            <Link
              href="/compare"
              className="inline-flex min-h-9 items-center justify-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 border border-border hover:border-accent hover:bg-slate-700 text-slate-200 transition-colors"
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              Сравнить каналы
            </Link>
          </div>
        </div>

        {selectionMode && activeNiche && (
          <div
            role="region"
            aria-label="Панель распределения каналов по нишам"
            className="rounded-xl border border-accent/30 bg-accent/5 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2 text-slate-200">
              <span>
                Выбрано: <strong className="font-mono text-accent">{selectedIds.size}</strong> из{' '}
                <span className="font-mono">{channels.length}</span>
              </span>
              <button
                type="button"
                onClick={handleSelectVisible}
                disabled={processedChannels.length === 0}
                className="rounded-lg border border-border bg-slate-900/80 hover:border-slate-600 px-2.5 py-1 text-slate-200 transition-colors disabled:opacity-50"
              >
                {processedChannels.length > 0 &&
                processedChannels.every((item) => selectedIds.has(item.id))
                  ? 'Снять с показанных'
                  : `Выбрать показанные (${processedChannels.length})`}
              </button>
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIdsList([])}
                  className="rounded-lg border border-border bg-slate-900/80 hover:border-slate-600 px-2.5 py-1 text-slate-300 transition-colors"
                >
                  Очистить
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => setIsTransferModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3 py-1.5 font-bold text-slate-950 transition-colors disabled:opacity-50"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>Перенести / скопировать ({selectedIds.size})</span>
            </button>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по названию или @username..."
              className="w-full bg-slate-900/90 border border-border/80 rounded-xl pl-9 pr-3.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-accent"
            />
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-400">
            <span>Всего: <strong className="text-white font-mono">{processedChannels.length}</strong></span>
            <ExportMenu items={[
              { label: 'Таблица каналов, CSV', onClick: () => handleExport('csv') },
              { label: 'Таблица каналов, JSON', onClick: () => handleExport('json') },
            ]} />
          </div>
        </div>

        <div
          className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/60"
          role="group"
          aria-label="Папки и теги каналов"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 mr-1">
            <Folder className="w-3.5 h-3.5 text-accent" />
            Папки:
          </span>
          <button
            type="button"
            onClick={() => setFolderFilter('')}
            aria-pressed={folderFilter === ''}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
              folderFilter === ''
                ? 'border-accent bg-accent/15 text-accent font-semibold'
                : 'border-border bg-slate-900/70 text-slate-300 hover:text-white hover:border-slate-600'
            }`}
          >
            <span>Все</span>
            <span className="font-mono text-[10px] opacity-80">{channels.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setFolderFilter(FAVORITES_FOLDER_KEY)}
            aria-pressed={folderFilter === FAVORITES_FOLDER_KEY}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
              folderFilter === FAVORITES_FOLDER_KEY
                ? 'border-amber-400/60 bg-amber-400/15 text-amber-300 font-semibold'
                : 'border-border bg-slate-900/70 text-slate-300 hover:text-white hover:border-slate-600'
            }`}
          >
            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
            <span>Избранное</span>
            <span className="font-mono text-[10px] opacity-80">{favoritesCount}</span>
          </button>
          {tagSummaries.map((item) => {
            const active = folderFilter.toLowerCase() === item.tag.toLowerCase();
            return (
              <button
                key={item.tag}
                type="button"
                onClick={() => setFolderFilter(active ? '' : item.tag)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-accent bg-accent/15 text-accent font-semibold'
                    : 'border-border bg-slate-900/70 text-slate-300 hover:text-white hover:border-slate-600'
                }`}
              >
                <span>{item.tag}</span>
                <span className="font-mono text-[10px] opacity-80">{item.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      <ChannelsDesktopTable
        channels={processedChannels}
        sortField={sortField}
        sortOrder={sortOrder}
        onSort={handleSort}
        localFavorites={localFavorites}
        onToggleFavorite={toggleFavorite}
        availableTags={availableTags}
        onTagsChange={updateChannelTags}
        selectionMode={selectionMode && Boolean(activeNiche)}
        selectedIds={selectedIds}
        onToggleSelect={handleToggleSelect}
        onToggleSelectAllVisible={handleSelectVisible}
      />

      <ChannelsMobileList
        channels={processedChannels}
        localFavorites={localFavorites}
        onToggleFavorite={toggleFavorite}
        availableTags={availableTags}
        onTagsChange={updateChannelTags}
        selectionMode={selectionMode && Boolean(activeNiche)}
        selectedIds={selectedIds}
        onToggleSelect={handleToggleSelect}
      />

      <TransferChannelsModal
        isOpen={isTransferModalOpen}
        channels={selectedChannelItems}
        onClose={() => setIsTransferModalOpen(false)}
        onCompleted={async (result) => {
          if (result.mode === 'move') {
            setSelectedIdsList([]);
            setSelectionMode(false);
          }
          await onChannelsChanged?.();
        }}
      />
    </div>
  );
}
