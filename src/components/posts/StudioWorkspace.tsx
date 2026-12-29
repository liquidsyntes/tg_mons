'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { PostDraftItem } from '@/lib/types';
import { useNiche } from '@/components/niches/NicheContext';
import { usePostSelection, type StudioSessionState } from './PostSelectionContext';
import { StudioEditor } from './StudioEditor';

export function StudioWorkspace({ id }: { id: string | null }) {
  const { activeNicheId, isMasterMode, loading } = useNiche();
  const [generation, setGeneration] = useState(0);
  if (!activeNicheId && !isMasterMode) {
    return loading ? (
      <div role="status" className="rounded border border-border bg-surface p-5 text-xs text-slate-300">
        Загружаем ниши...
      </div>
    ) : (
      <div className="rounded border border-border bg-surface p-5 text-xs text-slate-300">
        <Link className="font-semibold text-accent hover:underline" href="/niches">
          Выберите нишу для работы в Студии
        </Link>
      </div>
    );
  }
  return (
    <OpenDraft key={`${activeNicheId}:${id ?? 'new'}:${generation}`} id={id}
      personal={!isMasterMode} reset={() => setGeneration(value => value + 1)} />
  );
}

function OpenDraft({ id, personal, reset }: { id: string | null; personal: boolean; reset: () => void }) {
  const router = useRouter();
  const { studioSession, closeStudio, boardState } = usePostSelection();
  const { activeNicheId } = useNiche();
  const [initial] = useState(studioSession ?? {});
  const [local] = useState(() => id ? boardState?.[0][Number(id)] : undefined);
  const [session, setSession] = useState<StudioSessionState | null>(
    id === null && !personal ? initial : null,
  );
  const [error, setError] = useState('');

  useEffect(() => {
    closeStudio();
  }, [closeStudio]);

  useEffect(() => {
    if (!personal && id === null) return;
    if (id !== null && (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) {
      setError('Черновик недоступен');
      return;
    }
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(id ? `/api/posts/drafts/${id}` : '/api/posts/drafts?scope=studio', {
          headers: { 'X-Niche-Id': String(activeNicheId) }, signal: controller.signal, cache: 'no-store',
        });
        if (!response.ok) throw new Error('Черновик недоступен в этой нише');
        if (!id) {
          const scope: { userId: number; nicheId: number } = await response.json();
          if (!scope.userId || scope.nicheId !== activeNicheId) throw new Error();
          if (!controller.signal.aborted) setSession({ ...initial, scope });
          return;
        }
        const { draft }: { draft: PostDraftItem } = await response.json();
        if (!draft.userId || draft.nicheId !== activeNicheId) throw new Error();
        if (controller.signal.aborted) return;
        // Apply board input only after access is verified, preserving its base revision.
        setSession({
          scope: { userId: draft.userId, nicheId: draft.nicheId },
          serverDraft: draft,
          draft: local && local.text !== draft.draftText ? { ...draft, draftText: local.text, revision: local.revision } : draft,
        });
      } catch {
        if (!controller.signal.aborted) setError('Не удалось открыть черновик. Проверьте доступ и подключение.');
      }
    }
    void load();
    return () => controller.abort();
  }, [id, local, activeNicheId, initial, personal]);

  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
        <span>{error}</span>
        <Link className="font-semibold text-accent underline hover:text-white" href="/studio">
          К черновикам
        </Link>
      </div>
    );
  }
  if (!session) {
    return (
      <div role="status" className="rounded border border-border bg-surface p-5 text-xs text-slate-300">
        Загружаем черновик...
      </div>
    );
  }
  return (
    <StudioEditor session={session} personal={personal}
      onSelect={next => {
        if (next !== null) router.push(`/studio?id=${next}`);
        else if (id !== null) router.push('/studio');
        else {
          window.history.replaceState(null, '', '/studio');
          reset();
        }
      }}
      onCreated={draftId => window.history.replaceState(null, '', `/studio?id=${draftId}`)}
      onDeleted={() => { router.replace('/studio'); if (!id) reset(); }}
    />
  );
}
