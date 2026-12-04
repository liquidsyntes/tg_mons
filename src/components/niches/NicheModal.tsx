'use client';

import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, FolderKanban, Loader2, X } from 'lucide-react';
import { CPM_BENCHMARK_KEYS, NICHE_CPM_LABELS } from '@/lib/pricing';
import type { NicheColor, UserNicheSummary } from '@/lib/types';
import { NICHE_COLOR_LIST } from './niche-theme';

interface NicheModalProps {
  isOpen: boolean;
  initialNiche: UserNicheSummary | null;
  onClose: () => void;
  onSaved: (niche: UserNicheSummary, isCreate: boolean) => Promise<void> | void;
}

export function NicheModal({ isOpen, initialNiche, onClose, onSaved }: NicheModalProps) {
  const isEditing = initialNiche !== null;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState<NicheColor>('cyan');
  const [defaultCpmCategory, setDefaultCpmCategory] = useState('general');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setSaving(false);
    if (initialNiche) {
      setName(initialNiche.name);
      setDescription(initialNiche.description ?? '');
      setColor(initialNiche.color);
      setDefaultCpmCategory(initialNiche.defaultCpmCategory || 'general');
    } else {
      setName('');
      setDescription('');
      setColor('cyan');
      setDefaultCpmCategory('general');
    }
  }, [isOpen, initialNiche]);

  if (!isOpen) return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedName = name.replace(/\s+/g, ' ').trim();
    if (!trimmedName) {
      setError('Введите название ниши');
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const endpoint = isEditing ? `/api/niches/${initialNiche.id}` : '/api/niches';
      const method = isEditing ? 'PATCH' : 'POST';
      const response = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          description: description.trim() || null,
          color,
          defaultCpmCategory,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.niche) {
        throw new Error(data?.error || 'Не удалось сохранить нишу');
      }

      await onSaved(data.niche as UserNicheSummary, !isEditing);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error && err.message ? err.message : 'Ошибка сохранения ниши');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="niche-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
    >
      <div className="bg-surface border border-border rounded-2xl w-full max-w-md p-6 shadow-2xl relative">
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          aria-label="Закрыть окно"
          className="absolute top-4 right-4 text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-accent/10 border border-accent/30 flex items-center justify-center text-accent">
            <FolderKanban className="w-5 h-5" />
          </div>
          <div>
            <h2 id="niche-modal-title" className="text-lg font-semibold text-white">
              {isEditing ? 'Настройки ниши' : 'Новая ниша'}
            </h2>
            <p className="text-xs text-slate-400">
              Изолированное рабочее пространство каналов и аналитики
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="niche-name-input" className="block text-xs font-medium text-slate-300 mb-1.5">
              Название ниши
            </label>
            <input
              id="niche-name-input"
              type="text"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Например: Кофе / Кофейни"
              disabled={saving}
              autoFocus
              className="w-full bg-slate-900/90 border border-border rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent"
            />
          </div>

          <div>
            <label htmlFor="niche-desc-input" className="block text-xs font-medium text-slate-300 mb-1.5">
              Краткое описание (необязательно)
            </label>
            <textarea
              id="niche-desc-input"
              rows={2}
              maxLength={200}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Какие каналы и задачи отслеживаются в этой нише"
              disabled={saving}
              className="w-full bg-slate-900/90 border border-border rounded-xl px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent resize-none"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-300 mb-1.5">
              Цветовая метка
            </span>
            <div className="flex flex-wrap gap-2">
              {NICHE_COLOR_LIST.map((theme) => {
                const selected = color === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => setColor(theme.id)}
                    aria-label={theme.label}
                    aria-pressed={selected}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
                      selected
                        ? 'bg-slate-800 border-accent text-white'
                        : 'bg-slate-900/70 border-border text-slate-400 hover:text-white'
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${theme.dotClass}`} />
                    <span>{theme.label}</span>
                    {selected && <Check className="w-3 h-3 text-accent" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="niche-cpm-select" className="block text-xs font-medium text-slate-300 mb-1.5">
              Базовая ставка CPM для новых каналов
            </label>
            <select
              id="niche-cpm-select"
              value={defaultCpmCategory}
              onChange={(e) => setDefaultCpmCategory(e.target.value)}
              disabled={saving}
              className="w-full bg-slate-900/90 border border-border rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent"
            >
              {CPM_BENCHMARK_KEYS.map((key) => (
                <option key={key} value={key}>
                  {NICHE_CPM_LABELS[key] ?? key}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Используется как ориентир стоимости рекламы, если для канала не задана своя цена.
            </p>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-accent hover:bg-accent-hover text-slate-950 transition-colors disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isEditing ? 'Сохранить изменения' : 'Создать нишу'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
