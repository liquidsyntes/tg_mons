'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Copy,
  FolderInput,
  Loader2,
  Plus,
  X,
} from 'lucide-react';
import { CPM_BENCHMARK_KEYS, NICHE_CPM_LABELS } from '@/lib/pricing';
import type {
  NicheChannelTransferMode,
  NicheChannelTransferResult,
  NicheColor,
  UserNicheSummary,
} from '@/lib/types';
import { useNiche } from './NicheContext';
import { getNicheColorTheme, NICHE_COLOR_LIST } from './niche-theme';

export interface TransferChannelItem {
  id: number;
  title: string;
  username?: string | null;
  isMine?: boolean;
}

interface TransferChannelsModalProps {
  isOpen: boolean;
  channels: readonly TransferChannelItem[];
  onClose: () => void;
  onCompleted?: (result: NicheChannelTransferResult) => Promise<void> | void;
  onStayInSourceAfterMove?: () => void;
}

export function TransferChannelsModal({
  isOpen,
  channels,
  onClose,
  onCompleted,
  onStayInSourceAfterMove,
}: TransferChannelsModalProps) {
  const { niches, activeNiche, refreshNiches, switchNiche } = useNiche();
  const targetNiches = useMemo(
    () => niches.filter((item) => item.id !== activeNiche?.id),
    [niches, activeNiche?.id],
  );

  const [mode, setMode] = useState<NicheChannelTransferMode>('move');
  const [createNewNiche, setCreateNewNiche] = useState(false);
  const [selectedTargetNicheId, setSelectedTargetNicheId] = useState<number | ''>('');
  const [newNicheName, setNewNicheName] = useState('');
  const [newNicheColor, setNewNicheColor] = useState<NicheColor>('cyan');
  const [newNicheCpm, setNewNicheCpm] = useState('general');
  const [submitting, setSubmitting] = useState(false);
  const [switchingNiche, setSwitchingNiche] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completedResult, setCompletedResult] = useState<NicheChannelTransferResult | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) {
      return;
    }
    wasOpenRef.current = true;
    setMode('move');
    setError(null);
    setSubmitting(false);
    setSwitchingNiche(false);
    setCompletedResult(null);
    setNewNicheName('');
    setNewNicheColor('cyan');
    setNewNicheCpm('general');
    if (targetNiches.length > 0) {
      setCreateNewNiche(false);
      setSelectedTargetNicheId(targetNiches[0].id);
    } else {
      setCreateNewNiche(true);
      setSelectedTargetNicheId('');
    }
  }, [isOpen, targetNiches]);

  if (!isOpen) return null;

  const handleClose = () => {
    if (submitting || switchingNiche) return;
    const movedAway = completedResult?.mode === 'move';
    onClose();
    if (movedAway) {
      onStayInSourceAfterMove?.();
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (channels.length === 0) {
      setError('Не выбрано ни одного канала');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      let resolvedTargetId: number;

      if (createNewNiche) {
        const trimmedName = newNicheName.replace(/\s+/g, ' ').trim();
        if (!trimmedName) {
          throw new Error('Введите название новой ниши');
        }
        const createRes = await fetch('/api/niches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: trimmedName,
            color: newNicheColor,
            defaultCpmCategory: newNicheCpm,
          }),
        });
        const createPayload = (await createRes.json().catch(() => null)) as {
          niche?: UserNicheSummary;
          error?: string;
        } | null;
        if (!createRes.ok || !createPayload?.niche) {
          throw new Error(createPayload?.error || 'Не удалось создать целевую нишу');
        }
        resolvedTargetId = createPayload.niche.id;
      } else {
        if (typeof selectedTargetNicheId !== 'number' || selectedTargetNicheId <= 0) {
          throw new Error('Выберите целевую нишу');
        }
        resolvedTargetId = selectedTargetNicheId;
      }

      const transferRes = await fetch('/api/niches/transfer-channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(activeNiche?.id ? { sourceNicheId: activeNiche.id } : {}),
          targetNicheId: resolvedTargetId,
          channelIds: channels.map((item) => item.id),
          mode,
        }),
      });
      const transferPayload = (await transferRes.json().catch(() => null)) as {
        result?: NicheChannelTransferResult;
        error?: string;
      } | null;
      if (!transferRes.ok || !transferPayload?.result) {
        throw new Error(transferPayload?.error || 'Не удалось выполнить операцию');
      }

      await refreshNiches();
      await onCompleted?.(transferPayload.result);
      setCompletedResult(transferPayload.result);
    } catch (err: unknown) {
      setError(err instanceof Error && err.message ? err.message : 'Ошибка переноса каналов');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenTargetNiche = async () => {
    if (!completedResult) return;
    setSwitchingNiche(true);
    try {
      await switchNiche(completedResult.targetNicheId);
      onClose();
    } finally {
      setSwitchingNiche(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="transfer-channels-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
    >
      <div className="bg-surface border border-border rounded-2xl w-full max-w-lg p-6 shadow-2xl relative">
        <button
          type="button"
          onClick={handleClose}
          disabled={submitting || switchingNiche}
          aria-label="Закрыть окно"
          className="absolute top-4 right-4 text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-50"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-accent/10 border border-accent/30 flex items-center justify-center text-accent shrink-0">
            <FolderInput className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 id="transfer-channels-modal-title" className="text-lg font-semibold text-white">
              Распределение каналов по нишам
            </h2>
            <p className="text-xs text-slate-400 truncate">
              {activeNiche
                ? `Исходная ниша: «${activeNiche.name}»`
                : 'Перенос и копирование с сохранением тегов и ставок'}
            </p>
          </div>
        </div>

        {completedResult ? (
          <div className="space-y-4">
            <div
              role="status"
              className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2 text-xs text-emerald-200"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {completedResult.mode === 'move'
                    ? `Перенесено каналов в «${completedResult.targetNicheName}»: ${completedResult.movedCount}`
                    : `Обработано для «${completedResult.targetNicheName}»: ${completedResult.requestedCount}`}
                </span>
              </div>
              {completedResult.mode === 'copy' && (
                <p className="text-slate-300">
                  Добавлено новых копий: {completedResult.copiedCount}
                  {completedResult.alreadyInTargetCount > 0
                    ? `, уже были в нише (обновлены теги и ставки): ${completedResult.alreadyInTargetCount}`
                    : ''}
                  .
                </p>
              )}
              {completedResult.mergedIntoTargetCount > 0 && (
                <p className="text-slate-300">
                  Объединено с уже добавленными в целевой нише каналами:{' '}
                  {completedResult.mergedIntoTargetCount}.
                </p>
              )}
              {completedResult.demotedMineCount > 0 && (
                <p className="text-amber-200">
                  Статус «Мой канал» для {completedResult.demotedMineCount} кан. снят в целевой нише, чтобы сохранить один «Мой канал» на нишу.
                </p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleClose}
                disabled={switchingNiche}
                className="px-4 py-2 rounded-xl border border-border bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-200 transition-colors"
              >
                Остаться здесь
              </button>
              <button
                type="button"
                onClick={() => void handleOpenTargetNiche()}
                disabled={switchingNiche}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-slate-950 text-xs font-bold transition-colors disabled:opacity-50"
              >
                {switchingNiche && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Перейти в «{completedResult.targetNicheName}»</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="rounded-xl border border-border bg-slate-900/60 p-3 text-xs space-y-1">
              <div className="font-semibold text-slate-200">
                {channels.length === 1
                  ? `Канал: «${channels[0].title}»`
                  : `Выбрано каналов: ${channels.length}`}
              </div>
              {channels.length > 1 && (
                <div className="text-slate-400 truncate">
                  {channels
                    .slice(0, 4)
                    .map((item) => item.title)
                    .join(', ')}
                  {channels.length > 4 ? ` и ещё ${channels.length - 4}` : ''}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-slate-300">Действие</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="group" aria-label="Режим переноса">
                <button
                  type="button"
                  onClick={() => setMode('move')}
                  aria-pressed={mode === 'move'}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    mode === 'move'
                      ? 'border-accent bg-accent/10 text-white'
                      : 'border-border bg-slate-900/60 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <ArrowRightLeft className="w-3.5 h-3.5 text-accent" />
                    <span>Перенести</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                    Убрать из текущей ниши и перенести в выбранную нишу вместе с тегами и ставками.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('copy')}
                  aria-pressed={mode === 'copy'}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    mode === 'copy'
                      ? 'border-accent bg-accent/10 text-white'
                      : 'border-border bg-slate-900/60 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <Copy className="w-3.5 h-3.5 text-accent" />
                    <span>Скопировать</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                    Оставить в текущей нише и добавить копию в другую нишу без дублирования MTProto-сбора.
                  </p>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-300">Целевая ниша</span>
                {targetNiches.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCreateNewNiche((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
                  >
                    {createNewNiche ? (
                      <span>Выбрать существующую</span>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>Создать новую нишу</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {!createNewNiche && targetNiches.length > 0 ? (
                <div className="grid gap-1.5 max-h-48 overflow-y-auto pr-1">
                  {targetNiches.map((niche) => {
                    const selected = selectedTargetNicheId === niche.id;
                    const theme = getNicheColorTheme(niche.color);
                    return (
                      <button
                        key={niche.id}
                        type="button"
                        onClick={() => setSelectedTargetNicheId(niche.id)}
                        aria-pressed={selected}
                        className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                          selected
                            ? 'border-accent bg-accent/10 text-white'
                            : 'border-border bg-slate-900/60 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${theme.dotClass}`} />
                          <span className="text-xs font-semibold truncate">{niche.name}</span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                          {niche.totalChannels} кан.
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-border bg-slate-900/60 p-3.5 space-y-3">
                  <label className="block space-y-1 text-xs text-slate-300">
                    <span>Название новой ниши</span>
                    <input
                      type="text"
                      value={newNicheName}
                      onChange={(e) => setNewNicheName(e.target.value)}
                      maxLength={60}
                      placeholder="Например: Кофе / Кофейни"
                      className="w-full rounded-lg border border-border bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-accent"
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block space-y-1 text-xs text-slate-300">
                      <span>Базовая категория CPM</span>
                      <select
                        value={newNicheCpm}
                        onChange={(e) => setNewNicheCpm(e.target.value)}
                        className="w-full rounded-lg border border-border bg-slate-950 px-2.5 py-2 text-xs text-white focus:outline-none focus:border-accent"
                      >
                        {CPM_BENCHMARK_KEYS.map((key) => (
                          <option key={key} value={key}>
                            {NICHE_CPM_LABELS[key] ?? key}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="space-y-1 text-xs text-slate-300">
                      <span>Цветовая метка</span>
                      <div className="flex items-center gap-1.5 pt-1">
                        {NICHE_COLOR_LIST.map((item) => {
                          const active = newNicheColor === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setNewNicheColor(item.id)}
                              aria-label={`Цвет ${item.label}`}
                              aria-pressed={active}
                              className={`w-6 h-6 rounded-full flex items-center justify-center border transition-transform ${
                                active ? 'scale-110 border-white' : 'border-transparent opacity-75 hover:opacity-100'
                              }`}
                            >
                              <span className={`w-4 h-4 rounded-full flex items-center justify-center ${item.dotClass}`}>
                                {active && <Check className="w-2.5 h-2.5 text-slate-950 stroke-[3]" />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                className="px-4 py-2 rounded-xl border border-border bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-300 transition-colors disabled:opacity-50"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-slate-950 text-xs font-bold transition-colors disabled:opacity-50"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{mode === 'move' ? 'Перенести каналы' : 'Скопировать каналы'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
