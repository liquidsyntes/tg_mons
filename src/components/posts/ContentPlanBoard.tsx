'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  FileText,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { DataEvidenceDetails } from '@/components/DataEvidenceDetails';
import { HelpPopover } from '@/components/help/HelpPopover';
import {
  ALL_CONTENT_PLAN_STATUSES,
  CONTENT_PLAN_STATUS_LABELS,
  formatPlannedSlotDateTime,
  groupSavedPostsByStatus,
  normalizeContentPlanStatus,
} from '@/lib/metrics/content-plan';
import { inspectTelegramPostText } from '@/lib/telegram-post-limits';
import type {
  ContentPlanRecommendations,
  ContentPlanStatus,
  MyChannelVoiceSummary,
  PostDraftItem,
  PostDraftTargetFormat,
} from '@/lib/types';
import { usePostSelection } from './PostSelectionContext';
import { PublicationCoverage } from './PublicationCoverage';
import { PublicationResultCard } from './PublicationResultCard';

export interface ContentPlanBoardPatchPayload {
  expectedRevision: number;
  publishedPostId?: number | null;
  status?: ContentPlanStatus;
  plannedFor?: string | null;
  draftText?: string | null;
  note?: string | null;
  title?: string | null;
  targetFormat?: PostDraftTargetFormat;
}

export interface ContentPlanBoardProps {
  drafts: PostDraftItem[];
  recommendations: ContentPlanRecommendations | null;
  recommendationsLoading?: boolean;
  voiceProfile?: MyChannelVoiceSummary | null;
  onUpdateDraft: (draftId: number, patch: ContentPlanBoardPatchPayload) => Promise<number>;
  onDeleteDraft: (draftId: number) => Promise<void>;
  onOpenStudio: (draft: PostDraftItem) => void;
  onCreateFromScratch: () => void;
}

const COLUMN_ACCENT_CLASSES: Record<ContentPlanStatus, string> = {
  idea: 'border-t-slate-400/70',
  in_progress: 'border-t-amber-400/80',
  ready: 'border-t-emerald-400/80',
  published: 'border-t-accent/80',
};

export function ContentPlanBoard({
  drafts,
  recommendations,
  recommendationsLoading = false,
  voiceProfile = null,
  onUpdateDraft,
  onDeleteDraft,
  onOpenStudio,
  onCreateFromScratch,
}: ContentPlanBoardProps) {
  const localState = useState<Record<number, { text: string; revision: number }>>({});
  const [edits, setEdits] = usePostSelection().boardState ?? localState;
  const [savingDraftId, setSavingDraftId] = useState<number | null>(null);
  const [previewingDraftId, setPreviewingDraftId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (actionError) errorRef.current?.focus();
  }, [actionError]);

  const columns = useMemo(() => groupSavedPostsByStatus(drafts), [drafts]);
  const bestAvailableSlot = recommendations?.slots[0] ?? null;
  const guidance = recommendations?.formatGuidance ?? null;

  async function runDraftUpdate(
    draft: PostDraftItem,
    patch: Omit<ContentPlanBoardPatchPayload, 'expectedRevision'>,
    propagate = false,
  ) {
    const draftId = draft.id;
    const expectedRevision = edits[draftId]?.revision ?? draft.revision;
    setSavingDraftId(draftId);
    setActionError(null);
    try {
      const revision = await onUpdateDraft(draftId, { ...patch, expectedRevision });
      setEdits(current => {
        const edit = current[draftId];
        if (!edit || edit.revision !== expectedRevision) return current;
        const next = { ...current };
        if (edit.text === patch.draftText) delete next[draftId];
        else next[draftId] = { ...edit, revision };
        return next;
      });
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Не удалось обновить черновик контент-плана',
      );
      if (propagate) throw error;
    } finally {
      setSavingDraftId(current => (current === draftId ? null : current));
    }
  }

  async function runDraftDelete(draftId: number) {
    setSavingDraftId(draftId);
    setActionError(null);
    try {
      await onDeleteDraft(draftId);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Не удалось удалить черновик из контент-плана',
      );
    } finally {
      setSavingDraftId(current => (current === draftId ? null : current));
    }
  }

  async function runDraftPreview(draft: PostDraftItem) {
    setPreviewingDraftId(draft.id);
    setActionError(null);
    setPreviewNotice(null);
    try {
      const response = await fetch(`/api/posts/drafts/${draft.id}/preview`, {
        method: 'POST',
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        chatIdMasked?: string;
      } | null;
      if (!response.ok) {
        throw new Error(data?.error || 'Не удалось отправить превью в Telegram-бот');
      }
      const chatLabel = data?.chatIdMasked ? ` (чат ${data.chatIdMasked})` : '';
      setPreviewNotice(`Превью черновика #${draft.id} отправлено в Telegram-бот${chatLabel}.`);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Ошибка отправки превью в Telegram-бот',
      );
    } finally {
      setPreviewingDraftId(current => (current === draft.id ? null : current));
    }
  }

  return (
    <section aria-label="Доска контент-плана" className="space-y-4">
      <PublicationCoverage revision={drafts} />

      <div className="rounded-2xl border border-accent/30 bg-accent/10 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 flex-1 min-w-[240px]">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent">
              <Sparkles className="w-4 h-4" />
              <span>Рекомендации для контент-плана</span>
              <HelpPopover sectionId="content-plan-board" />
            </div>
            {recommendationsLoading ? (
              <p className="text-sm text-slate-300">
                Подбираю лучшие окна и формат для вашего канала...
              </p>
            ) : guidance ? (
              <>
                <p className="text-sm font-medium text-white">{guidance.summaryText}</p>
                <DataEvidenceDetails evidence={guidance.evidence} fallback={guidance.isFallback} />
              </>
            ) : recommendations && recommendations.slots.length > 0 ? (
              <p className="text-sm text-slate-200">
                Лучшие окна:{' '}
                {recommendations.slots
                  .slice(0, 3)
                  .map(slot => `${slot.label}${slot.isFallback ? ' (резервный ориентир)' : ''}`)
                  .join(', ')}
                {' · '}
                Отметьте «Мой канал» в настройках канала для персональной рекомендации формата.
              </p>
            ) : (
              <p className="text-sm text-slate-300">
                Добавьте каналы и отметьте «Мой канал», чтобы получать персональные подсказки по времени и формату публикаций.
              </p>
            )}
            {voiceProfile && voiceProfile.sampleSize > 0 && (
              <p className="text-xs text-slate-300">
                Голос «{voiceProfile.channelTitle}»: медиана {voiceProfile.medianLength} симв. ·{' '}
                {voiceProfile.optimalLengthLabel}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {guidance?.bestStructureLabel && (
              <span className="rounded-lg border border-accent/40 bg-slate-900/70 px-2.5 py-1 text-xs text-slate-200">
                Лучший приём: {guidance.bestStructureLabel}
              </span>
            )}
            <button
              type="button"
              onClick={onCreateFromScratch}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-bold text-slate-950 hover:opacity-90 transition-opacity"
            >
              <Plus className="w-4 h-4" />
              <span>Новый пост с нуля</span>
            </button>
          </div>
        </div>
      </div>

      {actionError && (
        <p
          role="alert"
          ref={errorRef}
          tabIndex={-1}
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          {actionError}
        </p>
      )}
      {previewNotice && (
        <p
          role="status"
          className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300"
        >
          {previewNotice}
        </p>
      )}

      {drafts.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center space-y-3">
          <p className="text-sm text-slate-400">
            В контент-плане пока нет черновиков. Нажмите «Новый пост с нуля» или выберите до 5 постов-референсов и отправьте их в Студию.
          </p>
          <button
            type="button"
            onClick={onCreateFromScratch}
            className="inline-flex items-center gap-1.5 rounded-xl border border-accent/50 bg-accent/15 px-4 py-2 text-xs font-semibold text-accent hover:bg-accent/25"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Создать первый черновик в Студии</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {ALL_CONTENT_PLAN_STATUSES.map(status => {
            const columnDrafts = columns[status];
            return (
              <div
                key={status}
                className={`flex flex-col rounded-xl border border-border border-t-2 ${COLUMN_ACCENT_CLASSES[status]} bg-surface/80 p-3 space-y-3`}
                aria-label={`Колонка: ${CONTENT_PLAN_STATUS_LABELS[status]}`}
              >
                <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
                  <h2 className="text-sm font-semibold text-white">
                    {CONTENT_PLAN_STATUS_LABELS[status]}
                  </h2>
                  <span className="rounded-lg bg-slate-800 px-2 py-0.5 text-xs font-mono text-slate-300">
                    {columnDrafts.length}
                  </span>
                </div>

                {columnDrafts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    Нет карточек в этом статусе
                  </p>
                ) : (
                  <div className="space-y-3">
                    {columnDrafts.map(draft => {
                      const currentStatus = normalizeContentPlanStatus(draft.status);
                      const textValue = edits[draft.id]?.text ?? draft.draftText ?? '';
                      const isDirtyDraft = textValue.trim() !== (draft.draftText ?? '').trim();
                      const plannedLabel = formatPlannedSlotDateTime(draft.plannedFor);
                      const isBusy = savingDraftId === draft.id;
                      const inspection = inspectTelegramPostText(textValue, draft.targetFormat);
                      const hooksCount = draft.variants?.hooks?.length ?? 0;

                      return (
                        <article
                          key={draft.id}
                          className="rounded-xl border border-border bg-slate-950/80 p-3 space-y-2.5"
                        >
                          <PublicationResultCard
                            result={draft.publicationResult}
                            disabled={isBusy}
                            onLink={id => runDraftUpdate(draft, { publishedPostId: id }, true)}
                          />

                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <h3 className="text-xs font-semibold text-white truncate">
                                {draft.title || `Черновик #${draft.id}`}
                              </h3>
                              <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                <span className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-300">
                                  {draft.references.length === 0
                                    ? 'С нуля'
                                    : `Реф.: ${draft.references.length}`}
                                </span>
                                <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-slate-300">
                                  {draft.targetFormat === 'media' ? 'Медиа · 1024' : 'Текст · 4096'}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono ${
                                    inspection.fitsLimit
                                      ? 'bg-slate-900 text-emerald-300'
                                      : 'bg-rose-500/20 text-rose-300'
                                  }`}
                                >
                                  {inspection.visibleLength}/{inspection.limit}
                                </span>
                                {hooksCount > 0 && (
                                  <span className="rounded bg-accent/15 px-1.5 py-0.5 text-accent">
                                    Хуки: {hooksCount}
                                  </span>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void runDraftDelete(draft.id)}
                              title="Удалить черновик"
                              aria-label="Удалить черновик"
                              className="rounded-lg border border-border p-1 text-slate-400 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {draft.references.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {draft.references.map(ref => (
                                <span
                                  key={ref.id}
                                  className="inline-flex max-w-full items-center gap-1 rounded border border-border/80 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300"
                                >
                                  <span className="text-accent font-medium truncate max-w-[110px]">
                                    {ref.post.channelTitle}
                                  </span>
                                  <span className="text-slate-500">#{ref.postId}</span>
                                </span>
                              ))}
                            </div>
                          )}

                          {draft.note && (
                            <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200 break-words">
                              <span className="font-semibold text-amber-300">Заметка: </span>
                              {draft.note}
                            </div>
                          )}

                          <div className="space-y-1.5 pt-1 border-t border-border/60">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                                <FileText className="w-3 h-3 text-accent" />
                                Текст черновика
                              </span>
                              {isDirtyDraft && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void runDraftUpdate(draft, { draftText: textValue })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg bg-accent px-2 py-0.5 text-[11px] font-semibold text-slate-950 hover:opacity-90 disabled:opacity-50"
                                >
                                  <Check className="w-3 h-3" />
                                  Сохранить
                                </button>
                              )}
                            </div>
                            <textarea
                              rows={2}
                              maxLength={8000}
                              aria-label="Текст черновика"
                              value={textValue}
                              onChange={event => {
                                const text = event.target.value;
                                setEdits(current => {
                                  const next = { ...current };
                                  if (text === draft.draftText && !isBusy) delete next[draft.id];
                                  else next[draft.id] = { text, revision: current[draft.id]?.revision ?? draft.revision };
                                  return next;
                                });
                              }}
                              placeholder="Нажмите «Открыть в Студии» или введите текст..."
                              className="w-full rounded-lg border border-border bg-slate-900 px-2 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-accent focus:outline-none"
                            />
                          </div>

                          <div className="space-y-2 pt-1">
                            {plannedLabel ? (
                              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-200">
                                <span className="inline-flex items-center gap-1 truncate">
                                  <Calendar className="w-3 h-3 shrink-0" />
                                  Слот: {plannedLabel}
                                </span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void runDraftUpdate(draft, { plannedFor: null })}
                                  title="Сбросить слот"
                                  aria-label="Сбросить слот"
                                  className="text-emerald-300 hover:text-white disabled:opacity-50"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              currentStatus !== 'published' &&
                              bestAvailableSlot && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void runDraftUpdate(draft, {
                                      plannedFor: bestAvailableSlot.dateTime,
                                    })
                                  }
                                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-[11px] font-medium text-accent hover:bg-accent/20 disabled:opacity-50"
                                >
                                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                                  <span>Поставить в лучший слот: {bestAvailableSlot.label}</span>
                                </button>
                              )
                            )}

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => onOpenStudio(edits[draft.id]
                                  ? { ...draft, draftText: textValue, revision: edits[draft.id].revision }
                                  : draft)}
                                className="inline-flex items-center justify-center gap-1 rounded-lg border border-accent/50 bg-accent/15 px-2.5 py-1.5 text-[11px] font-semibold text-accent hover:bg-accent/25 shrink-0"
                              >
                                <Wand2 className="w-3 h-3" />
                                <span>Открыть в Студии</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy || previewingDraftId === draft.id || !textValue.trim()}
                                onClick={() => void runDraftPreview(draft)}
                                aria-label="Отправить превью в Telegram-бот"
                                title="Отправить превью в Telegram-бот"
                                className="inline-flex items-center justify-center gap-1 rounded-lg border border-border bg-slate-900 px-2 py-1.5 text-[11px] font-medium text-slate-200 hover:border-accent/50 hover:text-white disabled:opacity-50 shrink-0"
                              >
                                <Send className="w-3 h-3 text-accent" />
                                <span>В бот</span>
                              </button>

                              <label className="block flex-1 min-w-0">
                                <span className="sr-only">Статус карточки</span>
                                <select
                                  aria-label="Статус карточки"
                                  disabled={isBusy}
                                  value={currentStatus}
                                  onChange={event =>
                                    void runDraftUpdate(draft, {
                                      status: event.target.value as ContentPlanStatus,
                                    })
                                  }
                                  className="w-full rounded-lg border border-border bg-slate-900 px-2 py-1.5 text-xs text-slate-200 focus:border-accent focus:outline-none disabled:opacity-50"
                                >
                                  {ALL_CONTENT_PLAN_STATUSES.map(optionStatus => (
                                    <option key={optionStatus} value={optionStatus}>
                                      {CONTENT_PLAN_STATUS_LABELS[optionStatus]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
