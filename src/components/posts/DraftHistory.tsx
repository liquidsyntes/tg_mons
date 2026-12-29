'use client';

import { useEffect, useState } from 'react';
import type { DraftContent, DraftVersion, PostDraftItem } from '@/lib/types';
import { DraftComparison } from './DraftComparison';

const reasons: Record<DraftVersion['reason'], string> = {
  initial: 'Исходная версия', manual: 'Сохранение', checkpoint: 'Контрольная точка',
  ai_generation: 'Генерация AI', ai_edit: 'Правка AI',
  before_restore: 'До восстановления', restore: 'Восстановление',
};

interface HistoryProps {
  draftId: number;
  revision: number;
  current: DraftContent;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onSaved: (draft: PostDraftItem, message: string) => void;
}

interface HistoryData {
  revision: number;
  limit: number;
  versions: DraftVersion[];
}

export function DraftHistory({ draftId, revision, current, busy, onBusy, onSaved }: HistoryProps) {
  const [data, setData] = useState<HistoryData | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const url = `/api/posts/drafts/${draftId}/versions`;

  useEffect(() => {
    let cancelled = false;
    setError('');
    setData(null);
    void fetch(url).then(async response => {
      const result: HistoryData & { error?: string } = await response.json();
      if (!response.ok || !Array.isArray(result.versions)) {
        throw new Error(result.error || 'Не удалось загрузить историю');
      }
      if (!cancelled) setData(result);
    }).catch(reason => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : 'Не удалось загрузить историю');
    });
    return () => { cancelled = true; };
  }, [url, revision, attempt]);

  const selected = data?.versions.find(item => item.id === selectedId) ?? data?.versions[0];
  const conflict = data && data.revision !== revision;

  async function submit(action: 'checkpoint' | 'restore' | 'copy') {
    if (busy || (!selected && action !== 'checkpoint')) return;
    if (action === 'restore' && !window.confirm(
      `Восстановить версию №${selected?.number}? Текущий текст и бриф останутся в истории. План и публикация сохранятся.`,
    )) return;
    onBusy(true);
    setError('');
    setNotice('');
    try {
      const path = action === 'copy' ? '/api/posts/drafts'
        : action === 'restore' ? `${url}/${selected?.id}/restore` : url;
      const body = action === 'copy'
        ? { copyFrom: { draftId, versionId: selected?.id } }
        : { expectedRevision: revision, working: current };
      const response = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const result: { draft?: PostDraftItem; error?: string } = await response.json();
      if (!response.ok || !result.draft) throw new Error(result.error || 'Не удалось сохранить версию');
      if (action === 'copy') {
        setNotice('Копия добавлена в раздел «Идеи» контент-плана.');
      } else {
        setSelectedId(null);
        onSaved(result.draft, action === 'restore' ? `Восстановлена версия №${selected?.number}` : 'Версия сохранена');
      }
      window.dispatchEvent(new CustomEvent('tgmon:draft-saved', { detail: result.draft }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить версию');
    } finally {
      onBusy(false);
    }
  }

  return (
    <section aria-label="История версий" className="space-y-3 rounded border border-border bg-slate-950/60 p-3.5 sm:p-4 text-xs text-slate-200">
      {error && (
        <div role="alert" className="text-rose-300">
          {error} <button type="button" onClick={() => setAttempt(n => n + 1)} className="underline">Обновить историю</button>
        </div>
      )}
      {notice && <p role="status" className="text-emerald-300">{notice}</p>}
      {!data && !error && <p role="status">Загружаем историю...</p>}
      {data && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-slate-400">Хранятся последние {data.limit} версий</span>
            <button type="button" disabled={busy || !!conflict} onClick={() => void submit('checkpoint')}
              className="rounded border border-accent/40 px-3 py-2 font-semibold text-accent disabled:opacity-50">
              Зафиксировать версию
            </button>
          </div>
          {conflict && <p role="alert" className="text-amber-300">Черновик уже изменён. Скопируйте свой текст и заново откройте карточку.</p>}
          {!selected ? <p>История пока пуста. Можно продолжить работу в редакторе или зафиксировать первую версию.</p> : (
            <>
              <select aria-label="Версия для сравнения" value={selected.id}
                onChange={e => { setSelectedId(Number(e.target.value)); setNotice(''); }}
                className="w-full rounded border border-border bg-slate-900 p-2 text-white">
                {data.versions.map(v => (
                  <option key={v.id} value={v.id}>
                    №{v.number} · {new Date(v.createdAt).toLocaleString('ru-RU')} · {reasons[v.reason]}
                  </option>
                ))}
              </select>
              <DraftComparison left={{ label: 'Сейчас', content: current }}
                right={{ label: `Версия №${selected.number}`, content: selected }} />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy || !!conflict} onClick={() => void submit('restore')}
                  className="rounded bg-accent px-3 py-2 font-semibold text-slate-950 disabled:opacity-50">
                  Восстановить версию
                </button>
                <button type="button" disabled={busy} onClick={() => void submit('copy')}
                  className="rounded border border-slate-600 px-3 py-2 text-white disabled:opacity-50">
                  Создать копию как идею
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
