'use client';

import React from 'react';
import { BarChart2, Check, Plus } from 'lucide-react';
import type { PostSelectionItem } from '@/lib/types';
import { usePostSelection } from './PostSelectionContext';

export interface PostAnalysisActionsProps {
  item: PostSelectionItem;
  compact?: boolean;
  className?: string;
}

export function PostAnalysisActions({
  item,
  compact = false,
  className = '',
}: PostAnalysisActionsProps) {
  const { isSelected, togglePost, openAnalysis } = usePostSelection();
  const selected = isSelected(item.id);
  const padClass = compact ? 'px-2 py-0.5 text-[11px]' : 'px-2 py-1 text-xs';

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 ${className}`}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => openAnalysis([item.id])}
        aria-label={`Разобрать публикацию #${item.id}`}
        className={`inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 font-medium text-sky-200 hover:bg-sky-500/20 transition-colors ${padClass}`}
      >
        <BarChart2 className="w-3.5 h-3.5 shrink-0" />
        <span>Разобрать</span>
      </button>

      <button
        type="button"
        aria-pressed={selected}
        aria-label={
          selected
            ? `Убрать публикацию #${item.id} из подборки`
            : `Добавить публикацию #${item.id} в подборку`
        }
        onClick={() => togglePost(item)}
        className={`inline-flex items-center gap-1 rounded-lg border font-medium transition-colors ${padClass} ${
          selected
            ? 'border-accent bg-accent/15 text-accent'
            : 'border-border bg-slate-900/80 text-slate-300 hover:border-slate-500 hover:text-white'
        }`}
      >
        {selected ? (
          <Check className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Plus className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{selected ? 'В подборке' : '+ В подборку'}</span>
      </button>
    </div>
  );
}
