'use client';

import React from 'react';
import { BarChart2, Trash2, Wand2, X } from 'lucide-react';
import { usePostSelection } from './PostSelectionContext';

export function PostSelectionTray() {
  const {
    selectedPosts,
    maxPosts,
    selectionNotice,
    removePost,
    clearSelection,
    dismissNotice,
    activeAnalysisPostIds,
    studioSession,
    openAnalysis,
    openStudioWithSelection,
  } = usePostSelection();

  if (selectedPosts.length === 0 || activeAnalysisPostIds !== null || studioSession !== null) {
    return null;
  }

  return (
    <aside
      aria-label="Подборка публикаций для разбора"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-4xl rounded-2xl border border-slate-700 bg-slate-900/95 backdrop-blur-md p-3 sm:p-4 shadow-2xl space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
          <span className="font-semibold text-white">
            Подборка для разбора:{' '}
            <span className="font-mono text-accent">
              {selectedPosts.length} / {maxPosts}
            </span>
          </span>
          {selectionNotice && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-200"
            >
              <span>{selectionNotice}</span>
              <button
                type="button"
                onClick={dismissNotice}
                aria-label="Скрыть уведомление"
                className="text-amber-300 hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={clearSelection}
            className="inline-flex items-center gap-1 rounded-xl border border-border bg-slate-950/80 px-3 py-1.5 text-xs text-slate-300 hover:text-white hover:border-slate-500 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Очистить</span>
          </button>
          <button
            type="button"
            onClick={() => openStudioWithSelection(selectedPosts.map((item) => item.id))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-accent/60 bg-accent/15 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/25 transition-colors"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>В студию ({selectedPosts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => openAnalysis(selectedPosts.map((item) => item.id))}
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:opacity-90 transition-opacity"
          >
            <BarChart2 className="w-3.5 h-3.5" />
            <span>Разобрать ({selectedPosts.length})</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {selectedPosts.map((post) => (
          <div
            key={post.id}
            className="inline-flex items-center gap-1.5 max-w-full rounded-lg border border-border bg-slate-950/90 px-2.5 py-1 text-xs text-slate-200"
          >
            <span className="font-semibold text-accent shrink-0">{post.channelTitle}:</span>
            <span className="truncate max-w-[180px] text-slate-300">
              {post.excerpt || `Пост #${post.id}`}
            </span>
            <button
              type="button"
              onClick={() => removePost(post.id)}
              aria-label={`Убрать пост #${post.id} из подборки`}
              className="text-slate-400 hover:text-rose-300 transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </aside>
  );
}
