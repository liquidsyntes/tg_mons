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
    return loading ? <p>Загружаем ниши...</p> : <Link href="/niches">Выберите нишу для работы в Студии</Link>;
  }
  return (
    <OpenDraft key={`${activeNicheId}:${id ?? 'new'}:${generation}`} id={id}
      personal={!isMasterMode} reset={() => setGeneration(value => value + 1)} />
  );
}

function OpenDraft({ id, personal, reset }: { id: string | null; personal: boolean; reset: () => void }) {
  const router = useRouter();
  const { studioSession, closeStudio, boardState } = usePostSelection();
  const [local] = useState(() => id ? boardState?.[0][Number(id)] : undefined);
  const [session, setSession] = useState<StudioSessionState | null>(
    id === null ? studioSession ?? {} : null,
  );
  const [error, setError] = useState('');

  useEffect(() => {
    closeStudio();
  }, [closeStudio]);

  useEffect(() => {
    if (id === null) return;
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
      setError('Черновик недоступен');
      return;
    }
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/posts/drafts/${id}`, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Черновик недоступен в этой нише');
        const { draft }: { draft: PostDraftItem } = await response.json();
        if (controller.signal.aborted) return;
        // Apply board input only after access is verified, preserving its base revision.
        setSession({
          draft: local ? { ...draft, draftText: local.text, revision: local.revision } : draft,
          unsaved: Boolean(local && local.text !== draft.draftText),
        });
      } catch {
        if (!controller.signal.aborted) setError('Не удалось открыть черновик. Проверьте доступ и подключение.');
      }
    }
    void load();
    return () => controller.abort();
  }, [id, local]);

  if (error) return <div role="alert">{error} <Link className="text-accent" href="/studio">К черновикам</Link></div>;
  if (!session) return <p role="status">Загружаем черновик...</p>;
  return (
    <StudioEditor session={session} personal={personal}
      onSelect={next => {
        if (next !== null) router.push(`/studio?id=${next}`);
        else if (id !== null) router.push('/studio');
        else reset();
      }}
      onCreated={draftId => router.replace(`/studio?id=${draftId}`)}
      onDeleted={() => router.replace('/studio')}
    />
  );
}
