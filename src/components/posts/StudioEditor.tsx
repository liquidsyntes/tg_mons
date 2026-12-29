'use client';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  Download,
  Eye,
  FileCode2,
  History,
  Link2,
  Loader2,
  Plus,
  Send,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { downloadMarkdown } from '@/lib/ai-markdown';
import { StudioDialogue, type StudioProposal } from './StudioDialogue';
import {
  ALL_CONTENT_PLAN_STATUSES,
  CONTENT_PLAN_STATUS_LABELS,
} from '@/lib/metrics/content-plan';
import {
  inspectTelegramPostText,
  parseTelegramHtmlToAst,
  telegramHtmlToMarkdown,
  wrapTextSelectionWithTag,
} from '@/lib/telegram-post-limits';
import { HelpPopover } from '@/components/help/HelpPopover';
import type {
  ContentPlanRecommendations,
  ContentPlanStatus,
  PostDraftBrief,
  MyChannelVoiceSummary,
  PostDraftItem,
  PostDraftTargetFormat,
  PostDraftVariants,
} from '@/lib/types';
import { usePostSelection, type StudioSessionState } from './PostSelectionContext';
import { studioSelection } from '@/lib/studio-fragment';
import { isStudioVariants } from '@/lib/studio-results';
import { BRIEF_LIMITS } from '@/lib/draft-brief';
import { backupPrefix, logoutKey, readBackups, type StudioBackup, type StudioFields } from '@/lib/studio-backup';
import { briefLabels, DraftComparison } from './DraftComparison';
import { DraftHistory } from './DraftHistory';
import { TelegramHtmlPreview } from './TelegramHtmlPreview';

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDraft(item: PostDraftItem): StudioFields {
  return {
    title: item.title ?? '', draftText: item.draftText, brief: item.brief,
    targetFormat: item.targetFormat, status: item.status, plannedForLocal: toDatetimeLocalValue(item.plannedFor),
    note: item.note ?? '', referencePostIds: item.references?.map(ref => ref.postId) ?? [],
  };
}

function sameInput(input: StudioFields, item: PostDraftItem) {
  const normalize = (value: StudioFields) => JSON.stringify({
    ...value, title: value.title.trim(), note: value.note.trim(),
    brief: Object.keys(briefLabels).map(key => value.brief[key as keyof PostDraftBrief]?.trim() || ''),
  });
  return normalize(input) === normalize(fromDraft(item));
}

const BRIEF_PLACEHOLDERS: Record<keyof PostDraftBrief, string> = {
  topic: 'Напр.: почему длинные посты снова обгоняют короткие',
  goal: 'Напр.: запустить дискуссию в комментариях и репосты',
  audience: 'Напр.: постоянные подписчики и новички в теме',
  angle: 'Напр.: личное наблюдение против популярного мифа',
  tone: 'Напр.: спокойный, ироничный, без менторства',
  desiredLength: 'Напр.: 900-1300 символов, 3-4 коротких абзаца',
  thesis: 'Напр.: дело не в длине текста, а в плотности смысла и первом абзаце, который сразу обозначает конфликт',
  requiredFacts: 'Напр.: за месяц разборы от 1200 симв. набрали в 1.8 раза больше пересылок; привести конкретный кейс',
  constraints: 'Напр.: без кликбейта, канцелярита, банальных вопросов в конце и призывов купить',
  additionalInstructions: 'Напр.: начать с острого тезиса, выделить главную мысль жирным, в финале задать один точный вопрос',
};

interface EditorProps {
  session: StudioSessionState;
  personal: boolean;
  onSelect: (id: number | null) => void;
  onCreated: (id: number) => void;
  onDeleted: () => void;
}

export function StudioEditor({ session, personal, onSelect, onCreated, onDeleted }: EditorProps) {
  const { selectedPosts, boardState } = usePostSelection();
  const { draft } = session;
  const [drafts, setDrafts] = useState<PostDraftItem[]>([]);
  const [listError, setListError] = useState(false);
  const [draftId, setDraftId] = useState(draft?.id ?? null);
  const [revision, setRevision] = useState(draft?.revision ?? null);
  const [brief, setBrief] = useState<PostDraftBrief>(draft?.brief ?? {
    topic: session.initialTopic, thesis: session.initialThesis,
  });
  const [applying, setApplying] = useState(false);
  const savedReferences = useRef(draft?.references.map(r => r.postId) ?? []);
  const [title, setTitle] = useState(draft?.title ?? session.initialTitle ?? '');
  const [draftText, setDraftText] = useState(draft?.draftText ?? session.initialDraftText ?? '');
  const [status, setStatus] = useState<ContentPlanStatus>(draft?.status ?? 'idea');
  const [targetFormat, setTargetFormat] = useState<PostDraftTargetFormat>(draft?.targetFormat ?? 'text');
  const [plannedForLocal, setPlannedForLocal] = useState(toDatetimeLocalValue(draft?.plannedFor ?? null));
  const [note, setNote] = useState(draft?.note ?? '');
  const [referencePostIds, setReferencePostIds] = useState(session.referencePostIds ?? savedReferences.current);
  const referenceDetails = referencePostIds.map(id => {
    const post = draft?.references.find(r => r.postId === id)?.post;
    const selection = session.materials?.find(p => p.id === id) ?? selectedPosts.find(p => p.id === id);
    const fullText = post?.text ?? selection?.excerpt ?? '';
    return {
      id,
      channelTitle: post?.channelTitle ?? selection?.channelTitle ?? 'Пост',
      excerpt: fullText.slice(0, 140),
      fullText,
    };
  });
  const [expandedRefIds, setExpandedRefIds] = useState<number[]>([]);
  const [variants, setVariants] = useState<PostDraftVariants | null>(draft?.variants ?? null);
  const [split, setSplit] = useState(true);
  const [activeTab, setActiveTab] = useState<'editor' | 'preview' | 'history'>('editor');
  const aiSectionRef = useRef<HTMLElement | null>(null);
  const fields = useMemo<StudioFields>(() => ({
    title, draftText, brief, targetFormat, status, plannedForLocal, note, referencePostIds,
  }), [title, draftText, brief, targetFormat, status, plannedForLocal, note, referencePostIds]);
  const snapshot = JSON.stringify({ ...fields, variants });
  const [saved, setSaved] = useState(() => session.serverDraft
    ? { ...fromDraft(session.serverDraft), variants }
    : session.initialDraftText ? null : { ...fields, variants });
  const emptyNew = !draftId && !title.trim() && !draftText.trim() && !note.trim() &&
    !Object.values(brief).some(value => value?.trim()) && !referencePostIds.length && !plannedForLocal;
  const dirty = JSON.stringify(saved) !== snapshot && !emptyNew;
  const canSave = dirty || (!draftId && !emptyNew);
  const mounted = useRef(false);
  const setEdits = boardState?.[1];
  function clearBoardEdit(id: number) {
    setEdits?.(current => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }
  const [voiceProfile, setVoiceProfile] = useState<MyChannelVoiceSummary | null>(null);
  const [recommendations, setRecommendations] = useState<ContentPlanRecommendations | null>(null);

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sendingPreview, setSendingPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewErrorCode, setPreviewErrorCode] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [copiedMode, setCopiedMode] = useState<'html' | 'plain' | null>(null);
  const [linkInputOpen, setLinkInputOpen] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('https://');

  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const [selection, setSelection] = useState<{ source: string; start: number; end: number }>();
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Touch handles and programmatic ranges can change without a React onSelect event.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    function readSelection() {
      if (!el || document.activeElement !== el) return;
      const { selectionStart, selectionEnd } = el;
      setSelection(selectionStart === selectionEnd ? undefined : {
        source: draftText, ...studioSelection(draftText, selectionStart, selectionEnd),
      });
    }
    el.addEventListener('select', readSelection);
    el.addEventListener('selectionchange', readSelection);
    return () => {
      el.removeEventListener('select', readSelection);
      el.removeEventListener('selectionchange', readSelection);
    };
  }, [activeTab, draftText]);

  useEffect(() => {
    mounted.current = true;
    function updateList(event: Event) {
      const item: PostDraftItem = (event as CustomEvent).detail;
      if (item.id && item.nicheId === (session.scope?.nicheId ?? draft?.nicheId)) setDrafts(prev => [item, ...prev.filter(d => d.id !== item.id)]);
    }
    window.addEventListener('tgmon:draft-saved', updateList);
    return () => {
      mounted.current = false;
      window.removeEventListener('tgmon:draft-saved', updateList);
    };
  }, [draft?.nicheId, session.scope]);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/posts/drafts')
      .then(async res => {
        if (!res.ok) throw new Error();
        return (await res.json()) as {
          drafts?: PostDraftItem[];
          recommendations?: ContentPlanRecommendations;
          voiceProfile?: MyChannelVoiceSummary | null;
        };
      })
      .then(data => {
        if (cancelled) return;
        setDrafts(data.drafts ?? []);
        if (data.recommendations) setRecommendations(data.recommendations);
        if (data.voiceProfile !== undefined) setVoiceProfile(data.voiceProfile);
      })
      .catch(() => {
        if (!cancelled) setListError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const inspection = useMemo(
    () => inspectTelegramPostText(draftText, targetFormat),
    [draftText, targetFormat],
  );
  const extraSelectedRefs = selectedPosts.filter(p => !referencePostIds.includes(p.id));

  function handleWrapSelection(openTag: string, closeTag: string, placeholder?: string) {
    const el = textareaRef.current;
    const start = el ? el.selectionStart : draftText.length;
    const end = el ? el.selectionEnd : draftText.length;
    const wrapped = wrapTextSelectionWithTag(draftText, start, end, openTag, closeTag, placeholder);
    if (wrapped.nextText.length > 8000) {
      setError('С разметкой текст превышает 8000 символов.');
      return;
    }
    setDraftText(wrapped.nextText);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(wrapped.selectionStart, wrapped.selectionEnd);
      }
    });
  }

  function handleApplySafeLink() {
    const trimmed = linkUrlInput.trim();
    if (!/^(https?:\/\/|tg:\/\/)/i.test(trimmed)) {
      setError('Ссылка должна начинаться с https://, http:// или tg://');
      return;
    }
    setError(null);
    handleWrapSelection(`<a href="${trimmed}">`, '</a>', 'текст ссылки');
    setLinkInputOpen(false);
  }

  async function handleCopy(mode: 'html' | 'plain') {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    const textToCopy =
      mode === 'html' ? draftText : parseTelegramHtmlToAst(draftText).visibleText;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(current => (current === mode ? null : current)), 1500);
    } catch {
      setError('Не удалось скопировать текст в буфер обмена');
    }
  }

  function handleDownloadMarkdown() {
    if (!draftText.trim()) {
      setError('Добавьте текст черновика перед выгрузкой в Markdown');
      return;
    }
    setError(null);
    const markdown = telegramHtmlToMarkdown(draftText);
    const body = title.trim() ? `# ${title.trim()}\n\n${markdown}` : markdown;
    downloadMarkdown(body, `post-draft-${draftId ?? 'new'}.md`);
  }

  async function handleSendTelegramPreview() {
    if (!draftText.trim()) {
      setError('Добавьте текст черновика перед отправкой превью в бот.');
      return;
    }
    setSendingPreview(true);
    setError(null);
    setPreviewErrorCode(null);
    setPreviewNotice(null);
    try {
      const response = await fetch('/api/posts/drafts/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(draftId !== null ? { draftId } : {}),
          title: title.trim() || null,
          draftText,
          targetFormat,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        code?: string;
        chatIdMasked?: string;
      } | null;
      if (!response.ok) {
        setPreviewErrorCode(data?.code ?? null);
        throw new Error(data?.error || 'Не удалось отправить превью в Telegram-бот');
      }
      const chatLabel = data?.chatIdMasked ? ` (чат ${data.chatIdMasked})` : '';
      setPreviewNotice(`Тестовое превью отправлено в ваш Telegram-бот${chatLabel}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка отправки превью в Telegram-бот');
    } finally {
      setSendingPreview(false);
    }
  }

  const { scope } = session;
  const [creationKey, setCreationKey] = useState(() => crypto.randomUUID());
  const [instance] = useState(() => crypto.randomUUID());
  const [copies, setCopies] = useState<ReturnType<typeof readBackups>>([]);
  const [storageFailed, setStorageFailed] = useState(false);
  const server = useRef(session.serverDraft ?? draft);
  const [conflict, setConflict] = useState<PostDraftItem | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const writing = useRef(false);
  const backupKey = scope ? backupPrefix(scope, draftId) + instance : '';
  const previousKey = useRef('');
  const recovered = useRef<(typeof copies)[number] | null>(null);
  const [sourceAnalysisId, setSourceAnalysisId] = useState(draft?.sourceAnalysisId ?? session.sourceAnalysisId);

  useEffect(() => {
    if (!scope) return;
    try {
      setCopies(readBackups(scope, draftId).filter(copy => copy.key !== backupKey));
    } catch {
      setStorageFailed(true);
    }
  }, [scope, draftId, backupKey]);

  useLayoutEffect(() => {
    if (!backupKey || stopped) return;
    try {
      if (dirty || saving || conflict) {
        const backup: StudioBackup = { fields, revision, creationKey, sourceAnalysisId, conflict: !!conflict };
        localStorage.setItem(backupKey, JSON.stringify(backup));
      } else {
        localStorage.removeItem(backupKey);
      }
      if (previousKey.current && previousKey.current !== backupKey) localStorage.removeItem(previousKey.current);
      previousKey.current = backupKey;
      const original = recovered.current;
      if (original && localStorage.getItem(original.key) === original.raw) localStorage.removeItem(original.key);
      recovered.current = null;
      setStorageFailed(false);
    } catch {
      setStorageFailed(true);
    }
  }, [backupKey, fields, dirty, saving, conflict, revision, creationKey, sourceAnalysisId, stopped]);

  useEffect(() => {
    const stop = (event?: Event) => {
      if (event?.type === 'tgmon:niche-changed' && event instanceof CustomEvent && event.detail === scope?.nicheId) return;
      mounted.current = false;
      setStopped(true);
      setCopies([]);
    };
    const storage = (event: StorageEvent) => {
      if (event.key === logoutKey) stop();
      else if (event.newValue === null) setCopies(prev => prev.filter(copy => copy.key !== event.key));
    };
    const online = () => setFailed(null);
    window.addEventListener('tgmon:niche-changed', stop);
    window.addEventListener(logoutKey, stop);
    window.addEventListener('storage', storage);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('tgmon:niche-changed', stop);
      window.removeEventListener(logoutKey, stop);
      window.removeEventListener('storage', storage);
      window.removeEventListener('online', online);
    };
  }, [scope]);

  useEffect(() => {
    if (stopped || (!dirty && !saving && !conflict)) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!mounted.current) return;
      event.preventDefault();
      event.returnValue = true;
    };
    const guard = (event: Event) => {
      if (!storageFailed || !(event.target instanceof Element)) return;
      if (event.type === 'submit' && !event.target.matches('form[action="/api/auth/logout"]')) return;
      if (event.type === 'click' && !event.target.closest('a[href], [aria-label="Все ниши"], [aria-label="Переключение ниши"] button')) return;
      if (!window.confirm('Локальная копия недоступна. Уйти и потерять несохранённый ввод?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', guard, true);
    document.addEventListener('submit', guard, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', guard, true);
      document.removeEventListener('submit', guard, true);
    };
  }, [dirty, saving, conflict, stopped, storageFailed]);

  function restoreLocal(copy: (typeof copies)[number]) {
    if (dirty && !window.confirm('Заменить текущий ввод локальной копией?')) return;
    const { fields: input, revision: base, creationKey: key, sourceAnalysisId: source } = copy.backup;
    recovered.current = copy;
    setCopies(prev => prev.filter(item => item !== copy));
    setCreationKey(key);
    setSourceAnalysisId(source);
    setTitle(input.title);
    setBrief(input.brief);
    setDraftText(input.draftText);
    setNote(input.note);
    setPlannedForLocal(input.plannedForLocal);
    setTargetFormat(input.targetFormat);
    setStatus(input.status);
    setReferencePostIds(input.referencePostIds);
    setRevision(base);
    setFailed(null);
    setError(null);
    if (draftId && server.current && (copy.backup.conflict || base !== server.current.revision)) {
      setConflict(server.current);
    }
  }

  function separateCopy() {
    server.current = undefined;
    setDraftId(null);
    setRevision(null);
    setCreationKey(crypto.randomUUID());
    setSaved(null);
    setStatus('idea');
    setPlannedForLocal('');
    setConflict(null);
    setError(null);
    setFailed(null);
    window.history.replaceState(null, '', '/studio');
  }

  const latest = useRef(snapshot);
  const deadline = useRef(0);
  useLayoutEffect(() => {
    latest.current = snapshot;
    deadline.current = Date.now() + 2000;
  }, [snapshot]);

  async function handleSave(automatic = false, proposal?: StudioProposal, copy = false) {
    if (!mounted.current || writing.current || historyBusy || deleting || stopped ||
        (conflict && !copy) || (!proposal && !canSave)) return false;
    writing.current = true;
    setSaving(true);
    setApplying(!!proposal);
    setError(null);
    setSaveNotice(null);
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (scope) {
      headers.set('X-Niche-Id', String(scope.nicheId));
      headers.set('X-Studio-User', String(scope.userId));
    }

    async function write(id: number | null, payload: object) {
      const response = await fetch(id ? `/api/posts/drafts/${id}` : '/api/posts/drafts', {
        method: id ? 'PATCH' : 'POST', headers, body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000),
      });
      const data: { draft?: PostDraftItem; error?: string; replayed?: boolean } = await response.json();
      if (!mounted.current) return;
      const item = data.draft;
      if (!item || (!response.ok && response.status !== 409)) throw new Error(data.error || 'Не удалось сохранить черновик');
      if ((id && id !== item.id) || (scope && (item.userId !== scope.userId || item.nicheId !== scope.nicheId))) {
        throw new Error('Изменился доступ');
      }
      if (proposal && (!Number.isSafeInteger(item.id) || item.id < 1 || !Number.isSafeInteger(item.revision) ||
          item.revision < 1 || typeof item.draftText !== 'string' || !item.brief || !Array.isArray(item.references) ||
          (item.title !== null && typeof item.title !== 'string') || (item.variants !== null && !isStudioVariants(item.variants)))) {
        throw new Error('Некорректный ответ при сохранении');
      }
      if (response.status === 409) {
        if (copy) throw new Error('Не удалось сохранить отдельную копию');
        server.current = item;
        setConflict(item);
        return;
      }
      return { item, replayed: data.replayed };
    }

    try {
      // Сначала фиксируем именно показанный исходник, даже при принятии до первого автосохранения.
      let id = draftId;
      let expectedRevision = revision;
      const values = { ...fields, variants };
      if (!copy && (!proposal || dirty || !id)) {
        const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) =>
          !id || !saved || JSON.stringify(value) !== JSON.stringify(saved[key as keyof typeof values])));
        if ('plannedForLocal' in changes) {
          delete changes.plannedForLocal;
          changes.plannedFor = plannedForLocal ? new Date(plannedForLocal).toISOString() : null;
        }
        const result = await write(id, {
          ...changes, versionReason: automatic || proposal ? 'autosave' : 'manual',
          ...(id ? { expectedRevision } : { creationKey, sourceAnalysisId }),
        });
        if (!result) return false;
        const { item, replayed } = result;
        if (!id) onCreated(item.id);
        id = item.id;
        expectedRevision = item.revision;
        server.current = item;
        setDraftId(id);
        setRevision(expectedRevision);
        if ((replayed && item.revision !== 1) || ((replayed || proposal) && !sameInput(fields, item))) {
          setConflict(item);
          return false;
        }
        clearBoardEdit(id);
        setSaved(values);
        setFailed(null);
        savedReferences.current = referencePostIds;
        window.dispatchEvent(new CustomEvent('tgmon:draft-saved', { detail: item }));
        if (latest.current === snapshot && !proposal) {
          setSaveNotice(automatic ? 'Сохранено' : 'Черновик сохранён в контент-план');
        }
      }
      if (!proposal) return true;
      if (!copy && (!id || !expectedRevision || latest.current !== snapshot)) return false;
      const { title, draftText, reason, variants: nextVariants, base } = proposal;
      const result = await write(copy ? null : id, {
        title, draftText, variants: nextVariants, versionReason: reason,
        ...(copy ? { creationKey: proposal.copyKey, status: 'idea', brief: base.brief,
          targetFormat: base.targetFormat, referencePostIds: base.referencePostIds } : { expectedRevision }),
      });
      if (!result) return false;
      const { item } = result;
      if (!item.variants || item.draftText !== draftText || (item.title ?? '') !== title.trim() ||
          (copy ? item.id === draftId || item.status !== 'idea' || item.publishedPostId != null
            : item.revision !== Number(expectedRevision) + 1)) {
        throw new Error('Сервер не подтвердил предложение. Проверьте сохранённую карточку.');
      }
      if (copy) {
        setSaveNotice('Копия добавлена в раздел «Идеи»');
      } else {
        server.current = item;
        setRevision(item.revision);
        setVariants(item.variants);
        setTitle(item.title ?? '');
        setDraftText(item.draftText);
        setSaved({ ...fields, title: item.title ?? '', draftText: item.draftText, variants: item.variants });
        setFailed(null);
        setActiveTab('editor');
        setSaveNotice('Правка принята. Исходник доступен в истории.');
      }
      window.dispatchEvent(new CustomEvent('tgmon:draft-saved', { detail: item }));
      return true;
    } catch (reason) {
      if (mounted.current) {
        if (!proposal) setFailed(snapshot);
        setError(reason instanceof Error && !(reason instanceof TypeError) ? reason.message : 'Нет связи. Повторите сохранение.');
      }
      return false;
    } finally {
      writing.current = false;
      if (mounted.current) {
        setSaving(false);
        setApplying(false);
      }
    }
  }

  const saveLatest = useRef(handleSave);
  useLayoutEffect(() => { saveLatest.current = handleSave; });
  useEffect(() => {
    if (!personal || !dirty || stopped || saving || historyBusy || deleting || conflict || failed === snapshot) return;
    const timer = window.setTimeout(() => void saveLatest.current(true), Math.max(0, deadline.current - Date.now()));
    return () => window.clearTimeout(timer);
  }, [personal, dirty, stopped, saving, historyBusy, deleting, conflict, failed, snapshot]);

  function applyVersion(draft: PostDraftItem, message: string) {
    if (!mounted.current) return;
    server.current = draft;
    clearBoardEdit(draft.id);
    setRevision(draft.revision);
    setBrief(draft.brief);
    setSaved({ ...fromDraft(draft), referencePostIds: savedReferences.current, variants: draft.variants });
    setFailed(null);
    setTitle(draft.title ?? '');
    setDraftText(draft.draftText);
    setTargetFormat(draft.targetFormat);
    setActiveTab('editor');
    setError(null);
    setSaveNotice(message);
  }

  async function handleDelete() {
    if (!draftId || !window.confirm('Удалить черновик вместе с историей?')) return;
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch(`/api/posts/drafts/${draftId}`, { method: 'DELETE' });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        throw new Error(data?.error || 'Не удалось удалить черновик');
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('tgmon:draft-saved', { detail: { deletedId: draftId } }));
      }
      if (!mounted.current) return;
      clearBoardEdit(draftId);
      if (backupKey) {
        try { localStorage.removeItem(backupKey); } catch { setStorageFailed(true); }
      }
      onDeleted();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка удаления черновика');
    } finally {
      setDeleting(false);
    }
  }

  const limitProgress = Math.min(100, Math.round((inspection.visibleLength / inspection.limit) * 100));

  function selectDraft(next: number | null) {
    if ((!dirty && !conflict) || window.confirm('Перейти без сохранения изменений на сервере?')) onSelect(next);
  }

  const editing = activeTab === 'editor';
  const filledBriefCount = (Object.keys(briefLabels) as (keyof PostDraftBrief)[])
    .filter(key => Boolean(brief[key]?.trim())).length;
  const compactBriefKeys: (keyof PostDraftBrief)[] = ['topic', 'goal', 'audience', 'angle', 'tone', 'desiredLength'];
  const detailedBriefKeys: (keyof PostDraftBrief)[] = ['thesis', 'requiredFacts', 'constraints', 'additionalInstructions'];
  const statusLabel = conflict
    ? 'Конфликт редакций'
    : saving
      ? 'Сохранение...'
      : failed === snapshot
        ? 'Ошибка сохранения'
        : dirty
          ? 'Есть изменения'
          : saveNotice || (draftId ? 'Сохранено' : 'Новый черновик');
  const statusDotClass = conflict || failed === snapshot
    ? 'bg-amber-400'
    : saving
      ? 'bg-accent animate-pulse'
      : dirty
        ? 'bg-sky-400'
        : 'bg-emerald-400';

  if (stopped) {
    return (
      <div role="alert" className="rounded border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
        Сеанс изменился. Откройте Студию заново.
      </div>
    );
  }

  const panelButton = 'rounded border border-border bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-500 hover:text-white aria-pressed:border-accent/50 aria-pressed:bg-slate-800 aria-pressed:text-accent disabled:opacity-50';

  function renderBriefField(key: keyof PostDraftBrief, rows: number) {
    const value = brief[key] ?? '';
    return (
      <label key={key} className="block min-w-0 space-y-1 text-xs">
        <span className="flex items-center justify-between gap-2 text-slate-300">
          <span className="font-medium">{briefLabels[key]}</span>
          <span className="font-mono text-[10px] text-slate-500">{value.length}/{BRIEF_LIMITS[key]}</span>
        </span>
        <textarea
          aria-label={briefLabels[key]}
          rows={rows}
          maxLength={BRIEF_LIMITS[key]}
          placeholder={BRIEF_PLACEHOLDERS[key]}
          value={value}
          onChange={e => setBrief({ ...brief, [key]: e.target.value })}
          className="block w-full resize-y rounded border border-border bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500/75 focus:border-accent focus:outline-none"
        />
      </label>
    );
  }

  return (
    <section aria-label="Студия подготовки поста" className="space-y-4 [&_:focus-visible]:!outline [&_:focus-visible]:!outline-2 [&_:focus-visible]:!outline-accent">
      {/* Шапка Студии */}
      <div className="rounded border border-border bg-surface p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 shrink-0">
            <Wand2 className="h-5 w-5 text-accent" />
            <h1 className="text-base sm:text-lg font-bold text-white">Студия</h1>
            <HelpPopover sectionId="post-studio" />
          </div>

          <Link
            href="/posts?saved=1&view=board"
            className="inline-flex items-center gap-1 rounded border border-border bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-500 hover:text-white shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">К контент-плану</span>
          </Link>

          <select
            aria-label="Черновики активной ниши"
            value={draftId ?? ''}
            disabled={saving || historyBusy || deleting}
            onChange={e => selectDraft(Number(e.target.value) || null)}
            className="w-full sm:w-auto sm:min-w-[220px] sm:max-w-xs rounded border border-border bg-slate-950 px-2.5 py-1.5 text-xs sm:text-sm text-white truncate"
          >
            <option value="">Новый пост</option>
            {drafts.map(item => (
              <option key={item.id} value={item.id}>
                {item.title || item.draftText.slice(0, 60) || `#${item.id}`}
              </option>
            ))}
          </select>

          <button
            type="button"
            className={panelButton}
            disabled={saving || historyBusy || deleting}
            onClick={() => selectDraft(null)}
          >
            С нуля
          </button>

          <span role="status" className="inline-flex items-center gap-1.5 text-xs text-slate-400 sm:ml-auto">
            <span className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass}`} />
            <span>{statusLabel}</span>
          </span>

          <button
            type="button"
            disabled={!personal || !canSave || saving || historyBusy || !!conflict || deleting || draftText.length > 8000}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded bg-accent px-4 py-1.5 text-xs font-bold text-slate-950 hover:opacity-90 disabled:opacity-50 shrink-0"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            <span>{draftId !== null ? 'Сохранить изменения' : 'Сохранить черновик'}</span>
          </button>
        </div>

        {(storageFailed || (dirty && backupKey && !storageFailed) || copies.length > 0 || !personal || draftText.length > 8000 || listError || previewNotice || error) && (
          <div className="space-y-2 border-t border-border/70 pt-3 [overflow-wrap:anywhere]">
            {storageFailed && (
              <p role="alert" className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                Локальная копия недоступна. При закрытии страницы можно потерять ввод.
              </p>
            )}
            {dirty && backupKey && !storageFailed && (
              <p className="text-xs text-slate-400">Есть локальная копия в этом браузере</p>
            )}
            {copies.map(copy => (
              <div key={copy.key} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-slate-950/70 px-3 py-2 text-xs text-slate-200">
                <span>
                  Локальная копия: {copy.backup.fields.title || copy.backup.fields.draftText.slice(0, 60) || 'Без заголовка'}
                </span>
                <button type="button" className={panelButton} disabled={saving || historyBusy || !!conflict} onClick={() => restoreLocal(copy)}>
                  Восстановить ввод
                </button>
              </div>
            ))}
            {!personal && (
              <p role="alert" className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                Для сохранения и личного превью войдите под персональной учётной записью.
              </p>
            )}
            {draftText.length > 8000 && (
              <p role="alert" className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                Сократите текст с разметкой до 8000 символов.
              </p>
            )}
            {listError && (
              <p role="alert" className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                Не удалось загрузить список черновиков и рекомендации.
              </p>
            )}
            {previewNotice && (
              <p role="status" className="rounded border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                {previewNotice}
              </p>
            )}
            {error && (
              <p role="alert" ref={errorRef} tabIndex={-1} className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                <span>{error}</span>
                {(previewErrorCode === 'telegram_not_linked' ||
                  previewErrorCode === 'non_private_chat') && (
                  <Link
                    href="/settings"
                    className="ml-2 font-semibold text-accent underline hover:text-white"
                  >
                    Перейти в Настройки
                  </Link>
                )}
              </p>
            )}
          </div>
        )}
      </div>

      {conflict && (
        <section className="space-y-3 rounded border border-amber-500/50 bg-surface p-4 text-xs">
          <h2 className="text-sm font-semibold text-amber-300">Серверная редакция отличается. Автосохранение остановлено.</h2>
          <DraftComparison left={{ label: 'Мой вариант', content: fields }} right={{ label: 'На сервере', content: conflict }} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={panelButton} disabled={applying} onClick={() => {
              if (!window.confirm('Заменить свой ввод серверной редакцией?')) return;
              savedReferences.current = conflict.references.map(ref => ref.postId);
              setReferencePostIds(savedReferences.current);
              setStatus(conflict.status);
              setPlannedForLocal(toDatetimeLocalValue(conflict.plannedFor));
              setNote(conflict.note ?? '');
              setVariants(conflict.variants);
              applyVersion(conflict, 'Открыта серверная редакция');
              setConflict(null);
            }}>Открыть серверную версию</button>
            <button type="button" className={panelButton} disabled={applying} onClick={separateCopy}>Сохранить свой вариант отдельной копией</button>
          </div>
        </section>
      )}

      <fieldset disabled={applying || historyBusy || deleting} className="min-w-0 space-y-4">
        {/* Шаг 1: Материалы и Бриф на всю ширину site-shell */}
        <section aria-label="Материалы и редакционный бриф" className="space-y-3">
          <details open className="rounded border border-border bg-surface">
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-white">
              <span className="inline-flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-accent/40 bg-accent/10 text-[11px] font-bold text-accent">1</span>
                <span>Материалы</span>
                <span className="text-xs font-normal text-slate-400">
                  {referencePostIds.length ? `Референсные посты (${referencePostIds.length}/5)` : 'С нуля (без референса)'}
                </span>
              </span>
            </summary>
            <div className="space-y-3 border-t border-border/80 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Референсные посты ({referencePostIds.length}/5)
                </h3>
                <div className="flex flex-wrap items-center gap-3">
                  {extraSelectedRefs.length > 0 && referencePostIds.length < 5 && (
                    <button
                      type="button"
                      onClick={() => {
                        const available = 5 - referencePostIds.length;
                        const added = extraSelectedRefs.slice(0, available);
                        setReferencePostIds(prev => [...prev, ...added.map(a => a.id)]);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Добавить из подборки ({extraSelectedRefs.length})
                    </button>
                  )}
                  <Link href="/posts" className="text-xs text-slate-400 hover:text-accent">
                    Перейти к поиску постов
                  </Link>
                </div>
              </div>
              {referenceDetails.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Референсы не выбраны - можно написать оригинальный пост с нуля по брифу ниже или подобрать посты в разделе «Поиск постов».
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {referenceDetails.map(ref => {
                    const isExpanded = expandedRefIds.includes(ref.id);
                    const hasMore = ref.fullText.length > 140;
                    return (
                      <div
                        key={ref.id}
                        className="flex flex-col justify-between gap-2 rounded border border-border bg-slate-950/80 p-3 text-xs [overflow-wrap:anywhere]"
                      >
                        <div className="space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-accent truncate">
                              {ref.channelTitle} · #{ref.id}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setReferencePostIds(prev => prev.filter(id => id !== ref.id));
                                setExpandedRefIds(prev => prev.filter(id => id !== ref.id));
                              }}
                              aria-label={`Открепить референс #${ref.id}`}
                              className="text-slate-400 hover:text-rose-300 shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <p className={isExpanded ? 'whitespace-pre-wrap text-slate-200' : 'line-clamp-2 text-slate-300'}>
                            {ref.fullText || 'Текст недоступен или отсутствует'}
                          </p>
                        </div>
                        {hasMore && (
                          <button
                            type="button"
                            onClick={() => setExpandedRefIds(prev =>
                              prev.includes(ref.id) ? prev.filter(id => id !== ref.id) : [...prev, ref.id],
                            )}
                            className="self-start text-[11px] font-medium text-accent hover:underline"
                          >
                            {isExpanded ? 'Свернуть' : 'Развернуть текст'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </details>

          <details open className="rounded border border-border bg-surface">
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-white">
              <span>Бриф</span>
              <span className="text-xs font-normal text-slate-400">Заполнено {filledBriefCount} из 10</span>
            </summary>
            <div className="space-y-3 border-t border-border/80 p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {compactBriefKeys.map(key => renderBriefField(key, 1))}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {detailedBriefKeys.map(key => renderBriefField(key, 2))}
              </div>
            </div>
          </details>
        </section>

        {/* Шаг 2: Работа с карточкой поста на всю ширину site-shell */}
        <section aria-label="Работа с карточкой поста" className="rounded border border-border bg-surface p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 pb-3">
            <div className="inline-flex items-center gap-2">
              <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-accent/40 bg-accent/10 text-[11px] font-bold text-accent">2</span>
              <h2 className="text-sm font-bold text-white">Работа с карточкой</h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex flex-wrap items-center gap-1 rounded border border-border bg-slate-950 p-0.5 text-xs">
                <button
                  type="button"
                  aria-pressed={activeTab === 'editor'}
                  onClick={() => setActiveTab('editor')}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs transition-colors ${
                    activeTab === 'editor'
                      ? 'bg-slate-800 text-white font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  Редактор
                </button>
                <button
                  type="button"
                  aria-pressed={activeTab === 'preview'}
                  onClick={() => setActiveTab('preview')}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs transition-colors ${
                    activeTab === 'preview'
                      ? 'bg-slate-800 text-white font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  Превью Telegram
                </button>
                {draftId !== null && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    aria-pressed={activeTab === 'history'}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs transition-colors ${
                      activeTab === 'history'
                        ? 'bg-slate-800 text-white font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <History className="h-3.5 w-3.5" />
                    История
                  </button>
                )}
              </div>

              <button
                type="button"
                aria-pressed={activeTab === 'editor' && split}
                onClick={() => {
                  if (activeTab !== 'editor') {
                    setActiveTab('editor');
                    setSplit(true);
                  } else {
                    setSplit(!split);
                  }
                }}
                className={`${panelButton} hidden lg:inline-flex items-center whitespace-nowrap`}
              >
                Текст и превью
              </button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-12">
            <label className="block space-y-1 sm:col-span-8">
              <span className="text-xs text-slate-300">Рабочий заголовок карточки</span>
              <input
                type="text"
                maxLength={200}
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="Короткое название идеи для доски контент-плана"
                className="w-full rounded border border-border bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-accent focus:outline-none"
              />
            </label>

            <div className="space-y-1 sm:col-span-4">
              <span className="block text-xs text-slate-300">Формат и лимит Telegram</span>
              <div className="grid grid-cols-2 gap-1 rounded border border-border bg-slate-950 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setTargetFormat('text')}
                  className={`whitespace-nowrap rounded px-2 py-1 font-medium transition-colors ${
                    targetFormat === 'text'
                      ? 'bg-accent text-slate-950 font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Текст · 4096
                </button>
                <button
                  type="button"
                  onClick={() => setTargetFormat('media')}
                  className={`whitespace-nowrap rounded px-2 py-1 font-medium transition-colors ${
                    targetFormat === 'media'
                      ? 'bg-accent text-slate-950 font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  С медиа · 1024
                </button>
              </div>
            </div>
          </div>

          {editing && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => handleWrapSelection('<b>', '</b>', 'жирный текст')}
                className="rounded border border-border bg-slate-950 px-2.5 py-1 text-xs font-bold text-slate-200 hover:border-accent/60"
                title="Жирный <b>"
              >
                B
              </button>
              <button
                type="button"
                onClick={() => handleWrapSelection('<i>', '</i>', 'курсив')}
                className="rounded border border-border bg-slate-950 px-2.5 py-1 text-xs italic text-slate-200 hover:border-accent/60"
                title="Курсив <i>"
              >
                I
              </button>
              <button
                type="button"
                onClick={() => handleWrapSelection('<u>', '</u>', 'подчёркнутый')}
                className="rounded border border-border bg-slate-950 px-2.5 py-1 text-xs underline text-slate-200 hover:border-accent/60"
                title="Подчёркнутый <u>"
              >
                U
              </button>
              <button
                type="button"
                onClick={() => handleWrapSelection('<s>', '</s>', 'зачёркнутый')}
                className="rounded border border-border bg-slate-950 px-2.5 py-1 text-xs line-through text-slate-200 hover:border-accent/60"
                title="Зачёркнутый <s>"
              >
                S
              </button>
              <button
                type="button"
                onClick={() => handleWrapSelection('<code>', '</code>', 'код')}
                className="rounded border border-border bg-slate-950 px-2.5 py-1 text-xs font-mono text-slate-200 hover:border-accent/60"
                title="Моноширинный <code>"
              >
                &lt;/&gt;
              </button>
              <button
                type="button"
                onClick={() => handleWrapSelection('<blockquote>', '</blockquote>', 'цитата')}
                className="rounded border border-border bg-slate-950 px-2.5 py-1 text-xs text-slate-200 hover:border-accent/60"
                title="Цитата <blockquote>"
              >
                Цитата
              </button>
              <button
                type="button"
                onClick={() => handleWrapSelection('<blockquote expandable>', '</blockquote>', 'сворачиваемая цитата')}
                className="rounded border border-border bg-slate-950 px-2.5 py-1 text-xs text-slate-200 hover:border-accent/60"
                title="Сворачиваемая цитата <blockquote expandable>"
              >
                Сворач. цитата
              </button>
              <button
                type="button"
                onClick={() => handleWrapSelection('<tg-spoiler>', '</tg-spoiler>', 'спойлер')}
                className="rounded border border-border bg-slate-950 px-2.5 py-1 text-xs text-slate-200 hover:border-accent/60"
                title="Спойлер <tg-spoiler>"
              >
                Спойлер
              </button>
              <button
                type="button"
                onClick={() => setLinkInputOpen(open => !open)}
                className="inline-flex items-center gap-1 rounded border border-border bg-slate-950 px-2.5 py-1 text-xs text-slate-200 hover:border-accent/60"
                title="Вставить ссылку <a>"
              >
                <Link2 className="w-3 h-3" />
                Ссылка
              </button>
            </div>
          )}

          {linkInputOpen && editing && (
            <div className="flex flex-wrap items-center gap-2 rounded border border-accent/35 bg-slate-950 p-2.5 text-xs">
              <input
                type="url"
                value={linkUrlInput}
                onChange={e => setLinkUrlInput(e.target.value)}
                placeholder="https://t.me/..."
                aria-label="URL ссылки"
                className="flex-1 min-w-[180px] rounded border border-border bg-slate-900 px-2.5 py-1 text-white focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                onClick={handleApplySafeLink}
                className="rounded bg-accent px-3 py-1 font-semibold text-slate-950"
              >
                Вставить
              </button>
              <button
                type="button"
                onClick={() => setLinkInputOpen(false)}
                className="rounded border border-border px-2.5 py-1 text-slate-300"
              >
                Отмена
              </button>
            </div>
          )}

          {activeTab === 'history' && draftId !== null && revision !== null ? (
            <DraftHistory
              key={draftId}
              draftId={draftId}
              revision={revision}
              current={{ title, draftText, targetFormat, brief }}
              busy={saving || historyBusy || !!conflict || deleting}
              onBusy={setHistoryBusy}
              onSaved={applyVersion}
            />
          ) : (
            <div className={split && activeTab === 'editor' ? 'grid gap-4 lg:grid-cols-2 items-start' : ''}>
              {activeTab !== 'preview' && (
                <div className="min-w-0">
                  <textarea
                    ref={textareaRef}
                    rows={14}
                    maxLength={8000}
                    aria-label="Текст черновика Telegram"
                    value={draftText}
                    onChange={e => { setSelection(undefined); setDraftText(e.target.value); }}
                    placeholder="Пишите текст поста здесь (поддерживаются теги <b>, <i>, <blockquote>, <tg-spoiler>, <a href='https://...'>)..."
                    className="w-full min-h-[320px] rounded border border-border bg-slate-950 p-3.5 text-sm leading-relaxed text-white placeholder:text-slate-500 focus:border-accent focus:outline-none font-sans"
                  />
                  <div ref={setToolbar} />
                </div>
              )}
              <div className={activeTab === 'preview' ? '' : split ? 'hidden lg:block min-w-0' : 'hidden'}>
                <TelegramHtmlPreview
                  text={draftText}
                  targetFormat={targetFormat}
                  channelTitle={voiceProfile?.channelTitle ?? null}
                  scrollable={activeTab === 'editor' && split}
                />
              </div>
            </div>
          )}

          {/* Limits & Validation bar */}
          <div className="rounded border border-border bg-slate-950/70 p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-slate-300">
                  Видимых символов (UTF-16):{' '}
                  <span
                    className={`font-mono font-bold ${
                      inspection.fitsLimit ? 'text-emerald-300' : 'text-rose-400'
                    }`}
                  >
                    {inspection.visibleLength} / {inspection.limit}
                  </span>
                  {!inspection.fitsLimit && (
                    <span className="ml-2 text-rose-400">
                      (превышение на {Math.abs(inspection.remainingChars)} симв.)
                    </span>
                  )}
                </span>
                <span className="text-slate-400">
                  С разметкой: <span className="font-mono text-slate-300">{draftText.length} / 8000</span>
                </span>
              </div>
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  inspection.isValidHtml
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {inspection.isValidHtml
                  ? 'Telegram HTML валиден'
                  : `Ошибок разметки: ${inspection.issues.length}`}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all ${
                  inspection.fitsLimit ? 'bg-accent' : 'bg-rose-500'
                }`}
                style={{ width: `${limitProgress}%` }}
              />
            </div>
            {!inspection.isValidHtml && editing && (
              <div className="flex items-start gap-1.5 text-[11px] text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{inspection.issues[0]?.message}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => void handleCopy('html')}
              className="inline-flex items-center gap-1.5 rounded border border-border bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
            >
              {copiedMode === 'html' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedMode === 'html' ? 'Скопировано' : 'Копировать HTML'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopy('plain')}
              className="inline-flex items-center gap-1.5 rounded border border-border bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
            >
              {copiedMode === 'plain' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedMode === 'plain' ? 'Скопировано' : 'Копировать текст'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="inline-flex items-center gap-1.5 rounded border border-border bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Скачать .md</span>
            </button>
            <button
              type="button"
              disabled={!personal || sendingPreview || saving || deleting}
              onClick={() => void handleSendTelegramPreview()}
              className="inline-flex items-center gap-1.5 rounded border border-accent/45 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/20 disabled:opacity-50"
            >
              {sendingPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{sendingPreview ? 'Отправляю...' : 'Тест в Telegram-бот'}</span>
            </button>
            {draftId !== null && (
              <button
                type="button"
                disabled={deleting || historyBusy || saving || !!conflict}
                onClick={() => void handleDelete()}
                className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 sm:ml-auto"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Удалить черновик</span>
              </button>
            )}
          </div>
        </section>

        {/* Шаг 3: AI-редактор (lg:col-span-8) + Профиль голоса и Контент-план (lg:col-span-4) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <section
            ref={aiSectionRef}
            aria-label="AI-редактор"
            className="min-w-0 rounded border border-border bg-surface p-4 sm:p-5 lg:col-span-8"
          >
            <StudioDialogue
              key={`${scope?.userId}:${scope?.nicheId}:${draft?.id}:${creationKey}`}
              scope={scope}
              draftId={draftId}
              current={{ title, draftText, brief, targetFormat, referencePostIds }}
              toolbar={toolbar}
              selection={selection?.source === draftText ? { start: selection.start, end: selection.end } : undefined}
              onFragment={() => {
                setSelection(undefined);
                aiSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
              }}
              variants={variants}
              canWrite={personal && !saving}
              conflict={!!conflict}
              onSave={(proposal, copy) => handleSave(false, proposal, copy)}
            />
          </section>

          <aside aria-label="Профиль голоса и контент-план" className="min-w-0 space-y-4 lg:col-span-4">
            {!voiceProfile ? (
              <div className="rounded border border-border bg-surface p-4 text-xs text-slate-400">
                Голос канала недоступен. Проверьте «Мой канал» и наличие публикаций.
              </div>
            ) : (
              <div className="rounded border border-accent/30 bg-surface p-4 space-y-1.5 text-xs">
                <div className="font-semibold text-accent">
                  Профиль голоса «{voiceProfile.channelTitle}» ({voiceProfile.sampleSize} орг. постов за {voiceProfile.windowDays} дн.)
                </div>
                <p className="text-slate-300">
                  Медиана: {voiceProfile.medianLength} симв. · Оптимум: {voiceProfile.optimalLengthLabel}
                </p>
                {voiceProfile.toneGuidelines.slice(0, 2).map((tip, i) => (
                  <p key={i} className="text-slate-400">
                    - {tip}
                  </p>
                ))}
              </div>
            )}

            <div className="rounded border border-border bg-surface p-4 space-y-3 text-xs">
              <div className="inline-flex items-center gap-2 border-b border-border/80 pb-2 w-full">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-accent/40 bg-accent/10 text-[11px] font-bold text-accent">3</span>
                <h2 className="text-sm font-bold text-white">Контент-план</h2>
              </div>

              <label className="block min-w-0 space-y-1">
                <span className="text-slate-400">Статус в контент-плане</span>
                <select
                  aria-label="Статус черновика в студии"
                  value={status}
                  onChange={e => setStatus(e.target.value as ContentPlanStatus)}
                  className="w-full rounded border border-border bg-slate-950 px-2.5 py-1.5 text-white focus:border-accent focus:outline-none"
                >
                  {ALL_CONTENT_PLAN_STATUSES.map(st => (
                    <option key={st} value={st}>
                      {CONTENT_PLAN_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block min-w-0 space-y-1">
                <span className="text-slate-400">Плановый слот</span>
                <input
                  type="datetime-local"
                  aria-label="Плановая дата и время"
                  value={plannedForLocal}
                  onChange={e => setPlannedForLocal(e.target.value)}
                  className="w-full rounded border border-border bg-slate-950 px-2.5 py-1.5 text-white focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block min-w-0 space-y-1">
                <span className="text-slate-400">Заметка для себя</span>
                <input
                  type="text"
                  maxLength={500}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  placeholder="Напр.: подобрать картинку"
                  className="w-full rounded border border-border bg-slate-950 px-2.5 py-1.5 text-white placeholder:text-slate-500 focus:border-accent focus:outline-none"
                />
              </label>

              {recommendations && recommendations.slots.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                    <Calendar className="w-3 h-3 text-accent" />
                    Лучшие окна:
                  </span>
                  {recommendations.slots.slice(0, 3).map(slot => (
                    <button
                      key={slot.dateTime}
                      type="button"
                      onClick={() => setPlannedForLocal(toDatetimeLocalValue(slot.dateTime))}
                      className="rounded border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11px] text-accent hover:bg-accent/20"
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      </fieldset>
    </section>
  );
}
