'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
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
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { downloadMarkdown } from '@/lib/ai-markdown';
import { aiRequest } from '@/lib/ai-request';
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
  DraftSaveReason,
  PostDraftBrief,
  MyChannelVoiceSummary,
  PostDraftItem,
  PostDraftTargetFormat,
  PostDraftVariants,
  PostStudioDraftAiResult,
  PostStudioTransformAction,
  PostStudioTransformAiResult,
} from '@/lib/types';
import { usePostSelection } from './PostSelectionContext';
import { DraftHistory } from './DraftHistory';
import { TelegramHtmlPreview } from './TelegramHtmlPreview';

const TRANSFORM_BUTTONS: ReadonlyArray<{ action: PostStudioTransformAction; label: string }> = [
  { action: 'shorten', label: 'Сократить' },
  { action: 'punch_hook', label: 'Усилить хук' },
  { action: 'adapt_voice', label: 'В голос канала' },
  { action: 'add_cta', label: 'Добавить CTA' },
  { action: 'structure_bullets', label: 'Список / буллиты' },
];

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function PostStudioModal() {
  const { studioSession, closeStudio, selectedPosts } = usePostSelection();
  const isOpen = studioSession !== null;

  const [draftId, setDraftId] = useState<number | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [savedBrief, setSavedBrief] = useState<PostDraftBrief>({});
  const [versionReason, setVersionReason] = useState<DraftSaveReason>('manual');
  const savedReferences = useRef<number[]>([]);
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [angle, setAngle] = useState('');
  const [draftText, setDraftText] = useState('');
  const [status, setStatus] = useState<ContentPlanStatus>('idea');
  const [targetFormat, setTargetFormat] = useState<PostDraftTargetFormat>('text');
  const [plannedForLocal, setPlannedForLocal] = useState('');
  const [note, setNote] = useState('');
  const [referencePostIds, setReferencePostIds] = useState<number[]>([]);
  const [referenceDetails, setReferenceDetails] = useState<
    Array<{ id: number; channelTitle: string; excerpt: string }>
  >([]);
  const [sourceAnalysisId, setSourceAnalysisId] = useState<number | null>(null);
  const [variants, setVariants] = useState<PostDraftVariants | null>(null);

  const [voiceProfile, setVoiceProfile] = useState<MyChannelVoiceSummary | null>(null);
  const [recommendations, setRecommendations] = useState<ContentPlanRecommendations | null>(null);

  const [activeTab, setActiveTab] = useState<'editor' | 'preview' | 'history'>('editor');
  const [generatingAi, setGeneratingAi] = useState(false);
  const [transformingAction, setTransformingAction] = useState<PostStudioTransformAction | null>(null);
  const [aiStatusNote, setAiStatusNote] = useState<string | null>(null);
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

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!studioSession) return;
    setVersionReason('manual');
    setSavedBrief(studioSession.draft?.brief ?? {});
    setError(null);
    setPreviewErrorCode(null);
    setSaveNotice(null);
    setPreviewNotice(null);
    setAiStatusNote(null);
    setActiveTab('editor');
    setLinkInputOpen(false);

    if (studioSession.draft) {
      const d = studioSession.draft;
      setDraftId(d.id);
      setTitle(d.title ?? '');
      setTopic(d.brief.topic ?? '');
      setAngle(d.brief.angle ?? '');
      setRevision(d.revision);
      setDraftText(d.draftText ?? '');
      setStatus(d.status);
      setTargetFormat(d.targetFormat);
      setPlannedForLocal(toDatetimeLocalValue(d.plannedFor));
      setNote(d.note ?? '');
      savedReferences.current = d.references.map(r => r.postId);
      setReferencePostIds(savedReferences.current);
      setReferenceDetails(
        d.references.map(r => ({
          id: r.postId,
          channelTitle: r.post.channelTitle,
          excerpt: (r.post.text ?? '').slice(0, 140),
        })),
      );
      setSourceAnalysisId(d.sourceAnalysisId);
      setVariants(d.variants);
    } else {
      const refs = studioSession.referencePostIds ?? [];
      setDraftId(null);
      setRevision(null);
      setTitle(studioSession.initialTitle ?? '');
      setTopic(studioSession.initialTopic ?? '');
      setAngle('');
      setDraftText(studioSession.initialDraftText ?? '');
      setStatus('idea');
      setTargetFormat('text');
      setPlannedForLocal('');
      setNote('');
      setReferencePostIds(refs);
      const fromSelection = refs.map(id => {
        const match = selectedPosts.find(p => p.id === id);
        return {
          id,
          channelTitle: match?.channelTitle ?? `Пост #${id}`,
          excerpt: match?.excerpt ?? '',
        };
      });
      setReferenceDetails(fromSelection);
      setSourceAnalysisId(studioSession.sourceAnalysisId ?? null);
      setVariants(null);
    }
  }, [studioSession, selectedPosts]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void fetch('/api/posts/drafts')
      .then(async res => {
        if (!res.ok) return null;
        return (await res.json()) as {
          recommendations?: ContentPlanRecommendations;
          voiceProfile?: MyChannelVoiceSummary | null;
        };
      })
      .then(data => {
        if (cancelled || !data) return;
        if (data.recommendations) setRecommendations(data.recommendations);
        if (data.voiceProfile !== undefined) setVoiceProfile(data.voiceProfile);
      })
      .catch(() => {
        // Non-blocking context hints.
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const inspection = useMemo(
    () => inspectTelegramPostText(draftText, targetFormat),
    [draftText, targetFormat],
  );

  if (!isOpen) return null;

  const extraSelectedRefs = selectedPosts.filter(p => !referencePostIds.includes(p.id));

  function handleWrapSelection(openTag: string, closeTag: string, placeholder?: string) {
    const el = textareaRef.current;
    const start = el ? el.selectionStart : draftText.length;
    const end = el ? el.selectionEnd : draftText.length;
    const wrapped = wrapTextSelectionWithTag(draftText, start, end, openTag, closeTag, placeholder);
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

  async function handleGenerateDraft() {
    if (referencePostIds.length === 0 && topic.trim().length === 0) {
      setError('Укажите тему или привяжите хотя бы 1 референсный пост.');
      return;
    }
    setGeneratingAi(true);
    setError(null);
    setAiStatusNote(null);
    try {
      const response = await aiRequest('/api/ai/post-studio/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(draftId ? { draftId } : {}),
          referencePostIds,
          topic: topic.trim(),
          angle: angle.trim() || undefined,
          draftText: draftText.trim() || undefined,
          targetFormat,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        result?: PostStudioDraftAiResult;
        voiceProfile?: MyChannelVoiceSummary | null;
      } | null;
      if (!response.ok || !data?.result) {
        throw new Error(data?.error || 'Не удалось сгенерировать черновик');
      }
      if (!title.trim()) {
        setTitle(data.result.title);
      }
      setVersionReason('ai_generation');
      setDraftText(data.result.draftText);
      setVariants({
        hooks: data.result.hooks,
        ctas: data.result.ctas,
        alternatives: data.result.alternatives,
        channelVoiceNotes: data.result.channelVoiceNotes,
        checklist: data.result.checklist,
        lastAiKind: 'post-draft',
        lastUpdatedAt: new Date().toISOString(),
      });
      if (data.voiceProfile !== undefined) setVoiceProfile(data.voiceProfile);
      setAiStatusNote('Черновик и альтернативные заходы сгенерированы.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка AI-генерации');
    } finally {
      setGeneratingAi(false);
    }
  }

  async function handleTransform(action: PostStudioTransformAction) {
    if (draftText.trim().length === 0) {
      setError('Сначала введите или сгенерируйте текст черновика.');
      return;
    }
    setTransformingAction(action);
    setError(null);
    setAiStatusNote(null);
    try {
      const response = await aiRequest('/api/ai/post-studio/transform', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(draftId ? { draftId } : {}),
          action,
          draftText,
          targetFormat,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        result?: PostStudioTransformAiResult;
      } | null;
      if (!response.ok || !data?.result) {
        throw new Error(data?.error || 'Не удалось выполнить правку');
      }
      setVersionReason('ai_edit');
      setDraftText(data.result.draftText);
      setVariants(prev => ({
        hooks: data.result?.hooks.length ? data.result.hooks : prev?.hooks ?? [],
        ctas: data.result?.ctas.length ? data.result.ctas : prev?.ctas ?? [],
        alternatives: prev?.alternatives,
        channelVoiceNotes: prev?.channelVoiceNotes,
        checklist: prev?.checklist,
        lastAiKind: 'post-transform',
        lastUpdatedAt: new Date().toISOString(),
      }));
      setAiStatusNote(data.result.summary || 'Правка применена.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка AI-редактирования');
    } finally {
      setTransformingAction(null);
    }
  }

  function applyHook(hookText: string) {
    const cleanHook = hookText.trim();
    if (!cleanHook) return;
    setVersionReason('ai_edit');
    if (!draftText.trim()) {
      setDraftText(cleanHook);
      return;
    }
    const paragraphs = draftText.split(/\n{2,}/);
    if (paragraphs.length > 1) {
      setDraftText(`${cleanHook}\n\n${paragraphs.slice(1).join('\n\n')}`);
    } else {
      setDraftText(`${cleanHook}\n\n${draftText}`);
    }
  }

  function appendCta(ctaText: string) {
    const cleanCta = ctaText.trim();
    if (!cleanCta) return;
    setVersionReason('ai_edit');
    setDraftText(prev => (prev.trim() ? `${prev.trimEnd()}\n\n${cleanCta}` : cleanCta));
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

  async function handleSave() {
    setSaving(true);
    setError(null);
    setSaveNotice(null);
    try {
      const plannedIso = plannedForLocal ? new Date(plannedForLocal).toISOString() : null;
      const payload = {
        title: title.trim() || null,
        draftText,
        status,
        targetFormat,
        plannedFor: plannedIso,
        note: note.trim() || null,
        brief: { topic, angle },
        versionReason,
        ...(draftId !== null ? { expectedRevision: revision } : {}),
        ...(draftId === null || referencePostIds !== savedReferences.current ? { referencePostIds } : {}),
        ...(variants ? { variants } : {}),
        ...(draftId === null && sourceAnalysisId ? { sourceAnalysisId } : {}),
      };

      const url = draftId ? `/api/posts/drafts/${draftId}` : '/api/posts/drafts';
      const method = draftId ? 'PATCH' : 'POST';
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        draft?: PostDraftItem;
      } | null;
      if (!response.ok || !data?.draft) {
        throw new Error(data?.error || 'Не удалось сохранить черновик');
      }

      setDraftId(data.draft.id);
      setRevision(data.draft.revision);
      setSavedBrief(data.draft.brief);
      setVersionReason('manual');
      savedReferences.current = referencePostIds;
      setSaveNotice('Черновик сохранён в контент-план');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('tgmon:draft-saved', { detail: data.draft }));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  }

  function applyVersion(draft: PostDraftItem, message: string) {
    setRevision(draft.revision);
    setSavedBrief(draft.brief);
    setTitle(draft.title ?? '');
    setDraftText(draft.draftText);
    setTopic(draft.brief.topic ?? '');
    setAngle(draft.brief.angle ?? '');
    setTargetFormat(draft.targetFormat);
    setVersionReason('manual');
    setActiveTab('editor');
    setError(null);
    setAiStatusNote(null);
    setSaveNotice(message);
  }

  async function handleDelete() {
    if (!draftId) return;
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
      closeStudio();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка удаления черновика');
    } finally {
      setDeleting(false);
    }
  }

  const limitProgress = Math.min(100, Math.round((inspection.visibleLength / inspection.limit) * 100));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Студия подготовки поста"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-2 sm:p-4"
    >
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-2.5">
            <Wand2 className="w-5 h-5 text-accent" />
            <h2 className="text-base sm:text-lg font-bold text-white">
              Студия поста для «Моего канала»
            </h2>
            <span className="rounded-lg border border-border bg-slate-950 px-2 py-0.5 text-xs text-slate-300">
              {referencePostIds.length === 0
                ? 'С нуля (без референса)'
                : `По ${referencePostIds.length} реф.`}
            </span>
            {voiceProfile && (
              <span className="rounded-lg border border-accent/35 bg-accent/10 px-2 py-0.5 text-xs text-accent">
                Канал: {voiceProfile.channelTitle}
              </span>
            )}
            <HelpPopover sectionId="post-studio" />
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={closeStudio}
            aria-label="Закрыть студию"
            className="rounded-lg border border-border p-1.5 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: two panes */}
        <fieldset disabled={saving} className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left Pane: Context, Voice & AI Generator */}
            <div className="space-y-4 lg:col-span-5">
              {/* References block */}
              <div className="rounded-xl border border-border bg-slate-950/70 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Референсные посты ({referencePostIds.length}/5)
                  </h3>
                  {extraSelectedRefs.length > 0 && referencePostIds.length < 5 && (
                    <button
                      type="button"
                      onClick={() => {
                        const available = 5 - referencePostIds.length;
                        const added = extraSelectedRefs.slice(0, available);
                        setReferencePostIds(prev => [...prev, ...added.map(a => a.id)]);
                        setReferenceDetails(prev => [
                          ...prev,
                          ...added.map(a => ({
                            id: a.id,
                            channelTitle: a.channelTitle,
                            excerpt: a.excerpt,
                          })),
                        ]);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                    >
                      <Plus className="w-3 h-3" />
                      Добавить из подборки ({extraSelectedRefs.length})
                    </button>
                  )}
                </div>
                {referenceDetails.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Референсы не выбраны - можно написать оригинальный пост с нуля по задаче ниже.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {referenceDetails.map(ref => (
                      <div
                        key={ref.id}
                        className="flex items-start justify-between gap-2 rounded-lg border border-border bg-slate-900/90 p-2 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-semibold text-accent truncate">
                            {ref.channelTitle} · #{ref.id}
                          </div>
                          <p className="line-clamp-2 text-slate-300">
                            {ref.excerpt || 'Публикация без текста'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setReferencePostIds(prev => prev.filter(id => id !== ref.id));
                            setReferenceDetails(prev => prev.filter(item => item.id !== ref.id));
                          }}
                          aria-label={`Открепить референс #${ref.id}`}
                          className="text-slate-400 hover:text-rose-300 shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Voice profile card */}
              {voiceProfile && (
                <div className="rounded-xl border border-accent/25 bg-accent/5 p-3.5 space-y-1.5 text-xs">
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

              {/* AI Draft Generator */}
              <div className="rounded-xl border border-border bg-slate-950/70 p-3.5 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-white">
                  <Sparkles className="w-3.5 h-3.5 text-accent" />
                  <span>AI-генерация черновика</span>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs text-slate-300">Тема / тезис или задача автора</span>
                  <textarea
                    rows={2}
                    maxLength={600}
                    value={topic}
                    onChange={e => setTopic(e.target.value)}
                    placeholder="Например: разбор 3 ошибок при запуске рекламы в Telegram на примере референсов"
                    className="w-full rounded-lg border border-border bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-accent focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs text-slate-300">Угол подачи (необязательно)</span>
                  <input
                    type="text"
                    maxLength={300}
                    value={angle}
                    onChange={e => setAngle(e.target.value)}
                    placeholder="Кейсовый / чек-лист / развенчание мифа..."
                    className="w-full rounded-lg border border-border bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-accent focus:outline-none"
                  />
                </label>

                <button
                  type="button"
                  disabled={generatingAi}
                  onClick={() => void handleGenerateDraft()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-3.5 py-2 text-xs font-bold text-slate-950 hover:opacity-90 disabled:opacity-50"
                >
                  {generatingAi ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {generatingAi ? 'Генерирую черновик...' : 'Сгенерировать черновик AI'}
                  </span>
                </button>
              </div>

              {/* Variants: hooks, CTAs, alternatives */}
              {variants && (
                <div className="rounded-xl border border-border bg-slate-950/70 p-3.5 space-y-3 text-xs">
                  {variants.hooks.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-200">
                        Варианты хука (нажмите, чтобы заменить 1-й абзац):
                      </div>
                      <div className="space-y-1">
                        {variants.hooks.map((hook, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => applyHook(hook)}
                            className="w-full text-left rounded-lg border border-border bg-slate-900 px-2.5 py-1.5 text-slate-200 hover:border-accent/60 hover:text-white transition-colors"
                          >
                            {hook}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {variants.ctas.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-200">
                        Концовки и CTA (нажмите, чтобы добавить вниз):
                      </div>
                      <div className="space-y-1">
                        {variants.ctas.map((cta, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => appendCta(cta)}
                            className="w-full text-left rounded-lg border border-border bg-slate-900 px-2.5 py-1.5 text-slate-200 hover:border-accent/60 hover:text-white transition-colors"
                          >
                            {cta}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {variants.alternatives && variants.alternatives.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-200">Альтернативные углы:</div>
                      <div className="space-y-1.5">
                        {variants.alternatives.map((alt, idx) => (
                          <div
                            key={idx}
                            className="rounded-lg border border-border bg-slate-900 p-2 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-accent">
                                {alt.angle || `Вариант ${idx + 1}`}: {alt.title}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (alt.title) setTitle(alt.title);
                                  setVersionReason('ai_generation');
                                  setDraftText(alt.draftText);
                                }}
                                className="text-[11px] font-semibold text-accent hover:underline shrink-0"
                              >
                                Взять в редактор
                              </button>
                            </div>
                            <p className="line-clamp-2 text-slate-400">{alt.draftText}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {variants.checklist && variants.checklist.length > 0 && (
                    <div className="space-y-1 border-t border-border/60 pt-2">
                      <div className="font-semibold text-slate-300">Чек-лист перед выходом:</div>
                      <ul className="list-disc pl-4 text-slate-400 space-y-0.5">
                        {variants.checklist.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Pane: Editor, Toolbar, Limits, Preview & Scheduling */}
            <div className="space-y-3.5 lg:col-span-7">
              <div className="grid gap-3 sm:grid-cols-12">
                <label className="block space-y-1 sm:col-span-7">
                  <span className="text-xs text-slate-300">Рабочий заголовок карточки</span>
                  <input
                    type="text"
                    maxLength={200}
                    value={title}
                    onChange={e => setTitle(e.target.value)}
                    placeholder="Короткое название идеи для доски контент-плана"
                    className="w-full rounded-lg border border-border bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-accent focus:outline-none"
                  />
                </label>

                <div className="space-y-1 sm:col-span-5">
                  <span className="block text-xs text-slate-300">Формат и лимит Telegram</span>
                  <div className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-slate-950 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setTargetFormat('text')}
                      className={`rounded px-2 py-1 font-medium transition-colors ${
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
                      className={`rounded px-2 py-1 font-medium transition-colors ${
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

              {/* Editor / Preview Switch & Formatting Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap rounded-lg border border-border bg-slate-950 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setActiveTab('editor')}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 ${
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
                    onClick={() => setActiveTab('preview')}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 ${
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
                      className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-slate-300 hover:text-white aria-pressed:bg-slate-800 aria-pressed:text-white"
                    >
                      <History className="h-3.5 w-3.5" />
                      История
                    </button>
                  )}
                </div>

                {activeTab === 'editor' && (
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleWrapSelection('<b>', '</b>', 'жирный текст')}
                      className="rounded border border-border bg-slate-950 px-2 py-1 text-xs font-bold text-slate-200 hover:border-accent/60"
                      title="Жирный <b>"
                    >
                      B
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWrapSelection('<i>', '</i>', 'курсив')}
                      className="rounded border border-border bg-slate-950 px-2 py-1 text-xs italic text-slate-200 hover:border-accent/60"
                      title="Курсив <i>"
                    >
                      I
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWrapSelection('<u>', '</u>', 'подчёркнутый')}
                      className="rounded border border-border bg-slate-950 px-2 py-1 text-xs underline text-slate-200 hover:border-accent/60"
                      title="Подчёркнутый <u>"
                    >
                      U
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWrapSelection('<s>', '</s>', 'зачёркнутый')}
                      className="rounded border border-border bg-slate-950 px-2 py-1 text-xs line-through text-slate-200 hover:border-accent/60"
                      title="Зачёркнутый <s>"
                    >
                      S
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWrapSelection('<code>', '</code>', 'код')}
                      className="rounded border border-border bg-slate-950 px-2 py-1 text-xs font-mono text-slate-200 hover:border-accent/60"
                      title="Моноширинный <code>"
                    >
                      &lt;/&gt;
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWrapSelection('<blockquote>', '</blockquote>', 'цитата')}
                      className="rounded border border-border bg-slate-950 px-2 py-1 text-xs text-slate-200 hover:border-accent/60"
                      title="Цитата <blockquote>"
                    >
                      Цитата
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWrapSelection('<tg-spoiler>', '</tg-spoiler>', 'спойлер')}
                      className="rounded border border-border bg-slate-950 px-2 py-1 text-xs text-slate-200 hover:border-accent/60"
                      title="Спойлер <tg-spoiler>"
                    >
                      Спойлер
                    </button>
                    <button
                      type="button"
                      onClick={() => setLinkInputOpen(open => !open)}
                      className="inline-flex items-center gap-1 rounded border border-border bg-slate-950 px-2 py-1 text-xs text-slate-200 hover:border-accent/60"
                      title="Вставить ссылку <a>"
                    >
                      <Link2 className="w-3 h-3" />
                      Ссылка
                    </button>
                  </div>
                )}
              </div>

              {linkInputOpen && activeTab === 'editor' && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/35 bg-slate-950 p-2 text-xs">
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
                    className="rounded bg-accent px-2.5 py-1 font-semibold text-slate-950"
                  >
                    Вставить
                  </button>
                  <button
                    type="button"
                    onClick={() => setLinkInputOpen(false)}
                    className="rounded border border-border px-2 py-1 text-slate-300"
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
                  current={{ title, draftText, targetFormat, brief: { ...savedBrief, topic, angle } }}
                  busy={saving || deleting || generatingAi || transformingAction !== null}
                  onBusy={setSaving}
                  onSaved={applyVersion}
                />
              ) : activeTab === 'editor' ? (
                <textarea
                  ref={textareaRef}
                  rows={12}
                  maxLength={8000}
                  aria-label="Текст черновика Telegram"
                  value={draftText}
                  onChange={e => setDraftText(e.target.value)}
                  placeholder="Пишите текст поста здесь (поддерживаются теги <b>, <i>, <blockquote>, <tg-spoiler>, <a href='https://...'>)..."
                  className="w-full rounded-xl border border-border bg-slate-950 p-3.5 text-sm leading-relaxed text-white placeholder:text-slate-500 focus:border-accent focus:outline-none font-sans"
                />
              ) : (
                <TelegramHtmlPreview
                  text={draftText}
                  targetFormat={targetFormat}
                  channelTitle={voiceProfile?.channelTitle ?? null}
                />
              )}

              {/* Quick AI transforms */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-400 mr-1">Быстрые правки AI:</span>
                {TRANSFORM_BUTTONS.map(btn => {
                  const isBusy = transformingAction === btn.action;
                  return (
                    <button
                      key={btn.action}
                      type="button"
                      disabled={transformingAction !== null || generatingAi}
                      onClick={() => void handleTransform(btn.action)}
                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 hover:border-accent/60 hover:text-white disabled:opacity-50"
                    >
                      {isBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{btn.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Limits & Validation bar */}
              <div className="rounded-xl border border-border bg-slate-950/70 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                {!inspection.isValidHtml && activeTab === 'editor' && (
                  <div className="flex items-start gap-1.5 text-[11px] text-amber-300">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{inspection.issues[0]?.message}</span>
                  </div>
                )}
              </div>

              {/* Status, Slot & Note */}
              <div className="grid gap-3 sm:grid-cols-3 rounded-xl border border-border bg-slate-950/70 p-3 text-xs">
                <label className="block space-y-1">
                  <span className="text-slate-400">Статус в контент-плане</span>
                  <select
                    aria-label="Статус черновика в студии"
                    value={status}
                    onChange={e => setStatus(e.target.value as ContentPlanStatus)}
                    className="w-full rounded-lg border border-border bg-slate-900 px-2.5 py-1.5 text-white focus:border-accent focus:outline-none"
                  >
                    {ALL_CONTENT_PLAN_STATUSES.map(st => (
                      <option key={st} value={st}>
                        {CONTENT_PLAN_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-400">Плановый слот</span>
                  <input
                    type="datetime-local"
                    aria-label="Плановая дата и время"
                    value={plannedForLocal}
                    onChange={e => setPlannedForLocal(e.target.value)}
                    className="w-full rounded-lg border border-border bg-slate-900 px-2.5 py-1.5 text-white focus:border-accent focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-slate-400">Заметка для себя</span>
                  <input
                    type="text"
                    maxLength={500}
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    placeholder="Напр.: подобрать картинку"
                    className="w-full rounded-lg border border-border bg-slate-900 px-2.5 py-1.5 text-white placeholder:text-slate-500 focus:border-accent focus:outline-none"
                  />
                </label>

                {recommendations && recommendations.slots.length > 0 && (
                  <div className="sm:col-span-3 flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                      <Calendar className="w-3 h-3 text-accent" />
                      Лучшие окна:
                    </span>
                    {recommendations.slots.slice(0, 3).map(slot => (
                      <button
                        key={slot.dateTime}
                        type="button"
                        onClick={() => setPlannedForLocal(toDatetimeLocalValue(slot.dateTime))}
                        className="rounded-lg border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11px] text-accent hover:bg-accent/20"
                      >
                        {slot.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {aiStatusNote && (
                <p role="status" className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-xs text-accent">
                  {aiStatusNote}
                </p>
              )}
              {saveNotice && (
                <p role="status" className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  {saveNotice}
                </p>
              )}
              {previewNotice && (
                <p role="status" className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  {previewNotice}
                </p>
              )}
              {error && (
                <p role="alert" ref={errorRef} tabIndex={-1} className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  <span>{error}</span>
                  {(previewErrorCode === 'telegram_not_linked' ||
                    previewErrorCode === 'non_private_chat') && (
                    <Link
                      href="/settings"
                      onClick={closeStudio}
                      className="ml-2 font-semibold text-accent underline hover:text-white"
                    >
                      Перейти в Настройки
                    </Link>
                  )}
                </p>
              )}
            </div>
          </div>
        </fieldset>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 sm:px-6 bg-slate-950/60">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy('html')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
            >
              {copiedMode === 'html' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedMode === 'html' ? 'Скопировано' : 'Копировать HTML'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopy('plain')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
            >
              {copiedMode === 'plain' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedMode === 'plain' ? 'Скопировано' : 'Копировать текст'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Скачать .md</span>
            </button>
            <button
              type="button"
              disabled={sendingPreview || saving || deleting}
              onClick={() => void handleSendTelegramPreview()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-accent/45 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/20 disabled:opacity-50"
            >
              {sendingPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{sendingPreview ? 'Отправляю...' : 'Тест в Telegram-бот'}</span>
            </button>
            {draftId !== null && (
              <button
                type="button"
                disabled={deleting || saving}
                onClick={() => void handleDelete()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Удалить черновик</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={closeStudio}
              className="rounded-xl border border-border px-4 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              Закрыть
            </button>
            <button
              type="button"
              disabled={saving || deleting}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-1.5 text-xs font-bold text-slate-950 hover:opacity-90 disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{draftId !== null ? 'Сохранить изменения' : 'Сохранить черновик'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
