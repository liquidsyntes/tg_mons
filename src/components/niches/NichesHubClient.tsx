'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Crown,
  Edit3,
  FileEdit,
  FolderKanban,
  Loader2,
  LogOut,
  Plus,
  Radio,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';
import { NICHE_CPM_LABELS } from '@/lib/pricing';
import type { UserNicheSummary } from '@/lib/types';
import { formatLocalePercent, formatNumber } from '@/lib/utils';
import { useNiche } from './NicheContext';
import { getNicheColorTheme } from './niche-theme';

export function NichesHubClient() {
  const {
    niches,
    loading,
    isMasterMode,
    switchNiche,
    refreshNiches,
    openCreateModal,
    openEditModal,
  } = useNiche();
  const [version, setVersion] = useState('...');
  const [enteringId, setEnteringId] = useState<number | null>(null);
  const [deletingNiche, setDeletingNiche] = useState<UserNicheSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/version', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { version?: string } | null) => {
        if (!active) return;
        setVersion(
          data?.version && /^[0-9a-f]{7}$/.test(data.version) ? data.version : 'н/д',
        );
      })
      .catch(() => {
        if (active) setVersion('н/д');
      });
    return () => {
      active = false;
    };
  }, []);

  const handleEnterNiche = async (nicheId: number) => {
    setEnteringId(nicheId);
    const ok = await switchNiche(nicheId, { navigateToRoot: true });
    if (!ok) {
      setEnteringId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingNiche) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const response = await fetch(`/api/niches/${deletingNiche.id}`, {
        method: 'DELETE',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || 'Не удалось удалить нишу');
      }
      setDeletingNiche(null);
      await refreshNiches();
    } catch (err: unknown) {
      setDeleteError(err instanceof Error && err.message ? err.message : 'Ошибка удаления ниши');
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background text-slate-100">
      <header className="border-b border-border bg-surface/85 backdrop-blur sticky top-0 z-30">
        <div className="site-shell mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl overflow-hidden flex items-center justify-center">
              <Image
                src="/tg_mon_logo.png"
                alt="TG Monitor Logo"
                width={36}
                height={36}
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <span className="font-bold text-sm sm:text-lg tracking-tight text-white flex items-center gap-2">
                TG Monitor
              </span>
              <span className="block mt-0.5 text-[10px] leading-none font-mono text-slate-500">
                v. {version}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/help"
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 border border-transparent transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden sm:inline">Справка</span>
            </Link>
            <Link
              href="/settings"
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 border border-transparent transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden sm:inline">Настройки</span>
            </Link>
            <form action="/api/auth/logout" method="post">
              <button
                type="submit"
                aria-label="Выйти из аккаунта"
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/10 border border-rose-500/20 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Выйти из аккаунта</span>
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="flex-1 site-shell w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-accent">
              <FolderKanban className="w-4 h-4" />
              <span>Рабочие пространства аккаунта</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white">
              Ваши ниши и тематики
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 max-w-2xl">
              Каждая ниша изолирует список каналов, своего «Моего канала», аналитику времени, тренды и контент-план, не смешивая разные проекты.
            </p>
          </div>

          {!isMasterMode && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-slate-950 text-xs font-bold transition-colors shadow-sm shadow-accent/20 shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Создать нишу</span>
            </button>
          )}
        </div>

        {isMasterMode ? (
          <div className="bg-surface border border-border rounded-2xl p-6 text-center space-y-4">
            <p className="text-sm text-slate-300">
              Вы вошли в системный мастер-режим без привязки к личному пользователю. Все каналы отображаются в общем глобальном списке.
            </p>
            <Link
              href="/"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-accent text-slate-950 text-xs font-bold hover:bg-accent-hover"
            >
              <span>Перейти к общему дашборду</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        ) : loading && niches.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((slot) => (
              <div
                key={slot}
                className="bg-surface border border-border rounded-2xl p-5 h-56 animate-pulse"
              />
            ))}
          </div>
        ) : niches.length === 0 ? (
          <div className="bg-surface border border-dashed border-border-subtle rounded-2xl p-8 sm:p-12 text-center max-w-2xl mx-auto space-y-5 my-8">
            <div className="w-14 h-14 rounded-2xl bg-accent/10 border border-accent/30 flex items-center justify-center text-accent mx-auto">
              <FolderKanban className="w-7 h-7 stroke-[2]" />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-bold text-white">Создайте вашу первую нишу</h2>
              <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto leading-relaxed">
                Разделяйте каналы по проектам или тематикам (например, «Кофе / Кофейни» и «Медиа»), чтобы для каждой ниши вести свой «Мой канал» и чистые метрики.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-accent hover:bg-accent-hover text-slate-950 text-xs font-bold transition-colors shadow-lg shadow-accent/15"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Создать первую нишу</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {niches.map((niche) => {
              const theme = getNicheColorTheme(niche.color);
              const isEntering = enteringId === niche.id;
              return (
                <div
                  key={niche.id}
                  className={`bg-surface border border-border rounded-2xl p-5 flex flex-col justify-between gap-4 relative overflow-hidden transition-colors ${theme.borderHoverClass}`}
                >
                  <div className={`absolute top-0 left-0 right-0 h-1 ${theme.barClass}`} />

                  <div className="space-y-3 pt-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${theme.dotClass}`} />
                          <h2 className="text-base font-bold text-white truncate">{niche.name}</h2>
                        </div>
                        {niche.description && (
                          <p className="text-xs text-slate-400 mt-1 line-clamp-2">
                            {niche.description}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(niche)}
                          title="Настроить нишу"
                          aria-label={`Настроить нишу ${niche.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setDeletingNiche(niche);
                          }}
                          title="Удалить нишу"
                          aria-label={`Удалить нишу ${niche.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${theme.badgeClass}`}>
                        {NICHE_CPM_LABELS[niche.defaultCpmCategory]?.split(' (')[0] ?? niche.defaultCpmCategory}
                      </span>
                      {niche.fraudSignals24h > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-300">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Сигналов 24ч: {niche.fraudSignals24h}</span>
                        </span>
                      )}
                      {niche.activeDraftsCount > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-border bg-slate-900/70 text-slate-300">
                          <FileEdit className="w-3 h-3 text-accent" />
                          <span>Черновиков: {niche.activeDraftsCount}</span>
                        </span>
                      )}
                    </div>

                    <div className="rounded-xl bg-slate-900/70 border border-border/80 px-3 py-2 text-xs">
                      {niche.myChannel ? (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Crown className="w-3.5 h-3.5 text-accent shrink-0" />
                            <span className="font-medium text-slate-200 truncate">
                              {niche.myChannel.title}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {formatNumber(niche.myChannel.currentMembers, 'н/д')}
                            {niche.myChannel.delta7dPercent !== null && (
                              <span
                                className={`ml-1.5 ${
                                  niche.myChannel.delta7dPercent >= 0
                                    ? 'text-emerald-400'
                                    : 'text-rose-400'
                                }`}
                              >
                                {niche.myChannel.delta7dPercent >= 0 ? '+' : ''}
                                {niche.myChannel.delta7dPercent}%
                              </span>
                            )}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-slate-500">
                          <Crown className="w-3.5 h-3.5 shrink-0" />
                          <span>«Мой канал» в этой нише не назначен</span>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-slate-900/50 border border-border/60 px-2.5 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-slate-400">
                          <Radio className="w-3 h-3" />
                          <span>Каналов</span>
                        </div>
                        <div className="font-mono font-semibold text-white mt-0.5">
                          {niche.activeChannels}
                          <span className="text-slate-500 font-normal">/{niche.totalChannels}</span>
                        </div>
                      </div>

                      <div className="rounded-lg bg-slate-900/50 border border-border/60 px-2.5 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-slate-400">
                          <Users className="w-3 h-3" />
                          <span>Аудитория</span>
                        </div>
                        <div className="font-mono font-semibold text-white mt-0.5">
                          {formatNumber(niche.totalSubscribers, '0')}
                        </div>
                      </div>

                      <div className="rounded-lg bg-slate-900/50 border border-border/60 px-2.5 py-2">
                        <div className="text-[11px] text-slate-400">Средний ERR</div>
                        <div className="font-mono font-semibold text-white mt-0.5">
                          {formatLocalePercent(niche.avgErr7d, 'н/д')}
                        </div>
                      </div>

                      <div className="rounded-lg bg-slate-900/50 border border-border/60 px-2.5 py-2">
                        <div className="text-[11px] text-slate-400">Постов 24ч</div>
                        <div className="font-mono font-semibold text-white mt-0.5">
                          {formatNumber(niche.posts24h, '0')}
                        </div>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isEntering}
                    onClick={() => void handleEnterNiche(niche.id)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-accent hover:text-slate-950 text-white text-xs font-semibold border border-border transition-colors disabled:opacity-50"
                  >
                    {isEntering ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Открытие ниши...</span>
                      </>
                    ) : (
                      <>
                        <span>Открыть нишу</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {deletingNiche && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-niche-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
        >
          <div className="bg-surface border border-border rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h2 id="delete-niche-title" className="text-base font-bold text-white">
                  Удалить нишу «{deletingNiche.name}»?
                </h2>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Подписки каналов, закладки, черновики контент-плана и AI-отчёты этой ниши будут удалены. Сама история общих Telegram-каналов сохранится, если они используются в других нишах.
                </p>
              </div>
            </div>

            {deleteError && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-400">
                {deleteError}
              </div>
            )}

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeletingNiche(null)}
                className="px-4 py-2 text-xs font-medium text-slate-400 hover:text-white rounded-xl hover:bg-slate-800"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-50"
              >
                {deleteBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Удалить нишу</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
