'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buildStudioFragment, parseStudioSelection } from '@/lib/studio-fragment';
import { Loader2, Sparkles } from 'lucide-react';
import { aiRequest, type AiRequestSession } from '@/lib/ai-request';
import {
  STUDIO_ACTIONS, STUDIO_LIMITS, type PostDraftVariants, type PostStudioTransformAction, type StudioSelection, type StudioTurn,
} from '@/lib/types';
import { isStudioAdvice, isPostStudioDraftAiResult, isPostStudioTransformAiResult, studioResultError } from '@/lib/studio-results';
import type { StudioFields } from '@/lib/studio-backup';
import type { StudioSessionState } from './PostSelectionContext';
import { DraftComparison } from './DraftComparison';

type Basis = Pick<StudioFields, 'title' | 'draftText' | 'brief' | 'targetFormat' | 'referencePostIds'>;
type VariantChange = { hook: string } | { cta: string } | { title: string; draftText: string };
type Action = 'draft' | PostStudioTransformAction;
type RequestSnapshot = {
  selection?: StudioSelection;
  base: Basis; action?: Action; body: string; instruction: string; advice: boolean; proposedTitle?: string;
};

export interface StudioProposal {
  fragment?: { selection: StudioSelection; replacement: string };
  base: Basis;
  title: string;
  draftText: string;
  variants: PostDraftVariants;
  reason: 'ai_generation' | 'ai_edit';
  copyKey: string;
  instruction: string;
  action?: Action;
  summary: string;
}

interface DialogueProps {
  toolbar: HTMLDivElement | null;
  selection?: StudioSelection;
  onFragment: () => void;
  scope: StudioSessionState['scope'];
  draftId: number | null;
  current: Basis;
  variants: PostDraftVariants | null;
  canWrite: boolean;
  conflict: boolean;
  onSave: (proposal: StudioProposal, copy: boolean) => Promise<boolean>;
}

const templates = [
  ['Изменить объём', 'Раскрой основную мысль подробнее без новых фактов.'],
  ['Усилить начало', 'Дай три варианта первой строки без кликбейта.', 'advice'],
  ['Сменить стиль', 'Напиши проще, в спокойном разговорном тоне.'],
  ['Перестроить текст', 'Начни с вывода, затем изложи аргументы и пример.'],
  ['Исправить ошибки', 'Исправь орфографию и пунктуацию, сохрани мой стиль.'],
  ['Убрать штампы', 'Замени штампы конкретными формулировками.'],
  ['Варианты концовки', 'Предложи три разных концовки без призыва к покупке.', 'advice'],
  ['Разобрать аргументы', 'Где не хватает доказательств? Отдели факты от предположений.', 'advice'],
] as const;

const button = 'rounded border border-border px-2 py-1.5 text-slate-200 hover:border-accent/60 aria-pressed:border-accent aria-pressed:text-accent disabled:opacity-50';
const primary = 'w-full sm:w-auto rounded bg-accent px-4 py-2 font-bold text-slate-950 hover:opacity-90 disabled:opacity-50';

function FragmentTools({ text, selection, busy, submit }: {
  text: string; selection: StudioSelection; busy: boolean; submit: (instruction: string) => void;
}) {
  const [custom, setCustom] = useState(false);
  const [task, setTask] = useState('');
  const range = parseStudioSelection(text, selection);
  if ('error' in range) {
    return (
      <p role="alert" className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
        {range.error}
      </p>
    );
  }
  return (
    <fieldset disabled={busy} className="mt-2.5 min-w-0 space-y-2 rounded border border-accent/35 bg-accent/5 p-3 text-xs">
      <legend className="px-1 font-semibold text-accent">AI · Только выделенный фрагмент</legend>
      <p className="truncate text-slate-300">{text.slice(selection.start, selection.end)}</p>
      <div className="flex flex-wrap gap-1.5">
        <button className={button} onClick={() => submit('Перепиши фрагмент яснее, сохрани смысл и стиль.')}>Переписать</button>
        <button className={button} onClick={() => submit('Сократи фрагмент, сохрани ключевые мысли.')}>Сократить</button>
        <button className={button} onClick={() => submit('Исправь ошибки в орфографии, пунктуации и грамматике.')}>Исправить</button>
        <button className={button} aria-expanded={custom} onClick={() => setCustom(!custom)}>Своя инструкция</button>
      </div>
      {custom && <>
        <textarea aria-label="Инструкция для фрагмента" autoFocus rows={2} maxLength={STUDIO_LIMITS.instruction}
          className="w-full rounded border border-border bg-slate-900 p-2 text-sm text-white"
          value={task} onChange={e => setTask(e.target.value)} />
        <button className="w-full sm:w-auto rounded bg-accent px-3.5 py-1.5 font-bold text-slate-950 hover:opacity-90 disabled:opacity-50" disabled={!task.trim()} onClick={() => submit(task.trim())}>Предложить замену</button>
      </>}
      <p className="text-slate-400">Запрос расходует бюджет AI. Перед заменой вы увидите сравнение.</p>
    </fieldset>
  );
}

function Variants({ variants, onChoose }: {
  variants: PostDraftVariants;
  onChoose: (change: VariantChange) => void;
}) {
  return (
    <div className="min-w-0 space-y-1">
      {variants.hooks.length > 0 && <h4 className="font-semibold">Варианты начала</h4>}
      {variants.hooks.map((hook, i) => <button key={i} className={button + ' block text-left'}
        onClick={() => onChoose({ hook })}>{hook}</button>)}
      {variants.ctas.length > 0 && <h4 className="font-semibold">Варианты концовки</h4>}
      {variants.ctas.map((cta, i) => <button key={i} className={button + ' block text-left'}
        onClick={() => onChoose({ cta })}>{cta}</button>)}
      {variants.alternatives?.map((alt, i) => (
        <details key={i}>
          <summary className="cursor-pointer">{alt.angle} · {alt.title}</summary>
          <p className="whitespace-pre-wrap">{alt.draftText}</p>
          <button className={button} onClick={() => onChoose(alt)}>Сравнить альтернативу</button>
        </details>
      ))}
      {variants.checklist?.map((text, i) => <p key={i}>Проверить · {text}</p>)}
    </div>
  );
}

export function StudioDialogue({ toolbar, selection, onFragment, scope, draftId, current, variants, canWrite, conflict, onSave }: DialogueProps) {
  const { draftText, targetFormat, brief, referencePostIds } = current;
  const [tools, setTools] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [advice, setAdvice] = useState(false);
  const [turns, setTurns] = useState<StudioTurn[]>([]);
  const [proposal, setProposal] = useState<StudioProposal>();
  const [notice, setNotice] = useState('');
  const comparison = useRef<HTMLElement>(null);
  const [reply, setReply] = useState<{ advice: boolean; notes: string[] }>();
  const [failure, setFailure] = useState<{ message: string; request: RequestSnapshot }>();
  const [accessLost, setAccessLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AiRequestSession>(new Map());
  const active = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => active.current?.abort(), []);

  function clear() {
    pending.current.clear();
    setNotice('');
    setTurns([]);
    setProposal(undefined);
    setReply(undefined);
    setFailure(undefined);
    setInstruction('');
    setAdvice(false);
  }

  async function send(request: RequestSnapshot) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setNotice('');
    setTools(false);
    setFailure(undefined);
    try {
      const headers = new Headers({ 'Content-Type': 'application/json', 'X-Studio-User': String(scope?.userId ?? null) });
      if (scope) headers.set('X-Niche-Id', String(scope.nicheId));
      const response = await aiRequest('/api/ai/post-studio/' + (request.action === 'draft' ? 'draft' : 'transform'), {
        method: 'POST', headers, body: request.body, signal: controller.signal,
      }, pending.current);
      const data: { result?: unknown; error?: unknown; code?: string } | null = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (response.status === 401 || data?.code === 'studio_scope_changed') {
        clear();
        setAccessLost(true);
        return;
      }
      let raw = data?.result;
      if (!response.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error :
          response.status === 429 ? 'Достигнут лимит AI' : 'Не удалось получить ответ редактора');
      }
      let fragment: StudioProposal['fragment'];
      if (request.selection) {
        const candidate = buildStudioFragment(request.base.draftText, request.selection, request.base.targetFormat, raw);
        if ('error' in candidate) throw new Error(candidate.error);
        fragment = { selection: request.selection, replacement: candidate.result.replacement };
        raw = { draftText: candidate.draftText, summary: candidate.result.summary, hooks: [], ctas: [] };
      }
      const generated = request.action === 'draft' && isPostStudioDraftAiResult(raw) ? raw : null;
      const result = request.advice ? (isStudioAdvice(raw) ? raw : null)
        : request.action === 'draft' ? generated
        : isPostStudioTransformAiResult(raw, request.action ?? 'custom') ? raw : null;
      if (!result) throw new Error(studioResultError(raw));
      const summary = result.summary || 'Подготовлен черновик по брифу.';
      if ('draftText' in result) {
        setProposal({
          fragment, base: request.base, action: request.action, instruction: request.instruction, summary,
          title: generated?.title ?? request.proposedTitle ?? request.base.title, draftText: result.draftText,
          reason: generated ? 'ai_generation' : 'ai_edit', copyKey: crypto.randomUUID(),
          variants: fragment && variants ? variants : {
            hooks: result.hooks, ctas: result.ctas, channelVoiceNotes: result.channelVoiceNotes,
            alternatives: generated?.alternatives, checklist: generated?.checklist,
            lastAiKind: generated ? 'post-draft' : 'post-transform', lastUpdatedAt: new Date().toISOString(),
          },
        });
      }
      if (fragment) requestAnimationFrame(() => comparison.current?.focus());
      setReply({ advice: request.advice, notes: result.channelVoiceNotes ?? [] });
      setTurns(previous => [...previous, { instruction: request.instruction, summary }].slice(-STUDIO_LIMITS.turns));
      if (instruction.trim() === request.instruction) setInstruction('');
    } catch (error) {
      if (!controller.signal.aborted) setFailure({
        request, message: error instanceof Error && !(error instanceof TypeError) ? error.message : 'Нет связи с редактором.',
      });
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const stale = proposal && (conflict || JSON.stringify(proposal.base) !== JSON.stringify(current));
  const tooLong = proposal && (proposal.draftText.length > 8000 || proposal.title.trim().length > 200);

  function submitFragment(range: StudioSelection, task: string, previous?: string) {
    setAdvice(false);
    onFragment();
    void send({
      base: current, instruction: task, selection: range, advice: false,
      body: JSON.stringify({
        draftId: draftId ?? undefined, draftText, targetFormat, brief, dialogue: turns,
        mode: 'fragment', selection: range, instruction: task, proposal: previous,
      }),
    });
  }

  function submit(action?: Action, repeat = false) {
    if (proposal?.fragment) {
      if (!stale) submitFragment(proposal.fragment.selection, repeat ? proposal.instruction : instruction.trim(), proposal.fragment.replacement);
      return;
    }
    const generate = action === 'draft';
    const ask = !repeat && !action && advice;
    const task = repeat && proposal ? proposal.instruction : instruction.trim();
    const body = JSON.stringify({
      draftId: draftId ?? undefined, draftText, targetFormat, brief, dialogue: turns,
      proposal: (repeat && stale) || tooLong ? undefined : proposal?.draftText,
      ...(generate ? { referencePostIds } : action ? { action } : { instruction: task, mode: ask ? 'advice' : 'edit' }),
    });
    void send({
      base: current, action, body, advice: ask, proposedTitle: stale || tooLong ? undefined : proposal?.title,
      instruction: generate ? 'Сгенерировать черновик' : action ? STUDIO_ACTIONS[action] : task,
    });
  }

  function choose(change: VariantChange, source: PostDraftVariants) {
    const text = proposal?.draftText ?? draftText;
    const gap = text.search(/\n{2,}/);
    const next = 'hook' in change
      ? change.hook.trim() + (gap >= 0 ? text.slice(gap) : text.trim() ? '\n\n' + text : '')
      : 'cta' in change ? (text.trim() ? text.trimEnd() + '\n\n' : '') + change.cta.trim() : change.draftText;
    const summary = 'hook' in change ? 'Новое начало' : 'cta' in change ? 'Добавлена концовка' : 'Альтернативный вариант';
    setFailure(undefined);
    setNotice('');
    setProposal({
      base: proposal?.base ?? current, title: ('title' in change && change.title) || (proposal?.title ?? current.title),
      draftText: next, variants: source, summary, copyKey: crypto.randomUUID(),
      reason: 'title' in change ? 'ai_generation' : 'ai_edit',
      action: 'hook' in change ? 'punch_hook' : 'cta' in change ? 'add_cta' : undefined,
      instruction: 'Предложи другой вариант поста.',
    });
    requestAnimationFrame(() => comparison.current?.focus());
  }

  function dismiss(message: string) {
    setProposal(undefined);
    setFailure(undefined);
    setNotice(message);
    setAdvice(false);
    input.current?.focus();
  }

  async function save(copy: boolean) {
    if (!proposal || (!copy && stale) || tooLong || busy || !canWrite) return;
    if (await onSave(proposal, copy)) {
      dismiss(copy ? 'Копия добавлена в раздел «Идеи».' : 'Правка принята.');
    }
  }

  if (accessLost) return <p role="alert">Доступ к материалам или сеансу изменился. Откройте Студию заново.</p>;
  const last = turns.at(-1);
  const canGenerate = brief.topic?.trim() || referencePostIds.length;
  return (
    <div className="space-y-3 text-xs leading-relaxed">
      {toolbar && selection && createPortal(
        <FragmentTools key={`${selection.start}:${selection.end}`} text={draftText} selection={selection}
          busy={busy} submit={task => submitFragment(selection, task)} />, toolbar,
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-accent" />
          <h2 className="text-sm font-bold text-white">AI-редактор</h2>
        </div>
        <div className="inline-flex items-center gap-1 rounded border border-border bg-slate-950 p-0.5">
          <button className={button} aria-pressed={!tools} onClick={() => setTools(false)}>Диалог</button>
          <button className={button} disabled={!!proposal?.fragment || busy} aria-pressed={tools} onClick={() => setTools(true)}>Инструменты</button>
        </div>
      </div>
      <p className="text-slate-400">Отправка задания, генерация и быстрые правки расходуют бюджет AI.</p>
      {tools ? (
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <button className={primary} disabled={!canGenerate} onClick={() => submit('draft')}>Сгенерировать черновик AI</button>
          {!canGenerate && <p className="text-slate-400">Для генерации укажите тему или добавьте материалы.</p>}
          <h3 className="font-semibold">Быстрые правки AI</h3>
          <div className="flex flex-wrap gap-1">
            {(Object.keys(STUDIO_ACTIONS) as Array<keyof typeof STUDIO_ACTIONS>).map(action => (
              <button key={action} className={button} disabled={!proposal && !draftText.trim()} onClick={() => submit(action)}>{STUDIO_ACTIONS[action]}</button>
            ))}
          </div>
          <h3 className="font-semibold">Шаблоны для диалога</h3>
          <div className="flex flex-wrap gap-1">
            {templates.map(([label, text, mode]) => (
              <button key={label} className={button} onClick={() => {
                setInstruction(text);
                setAdvice(mode === 'advice');
                setTools(false);
                requestAnimationFrame(() => input.current?.focus());
              }}>{label}</button>
            ))}
          </div>
        </fieldset>
      ) : (
        <>
          <fieldset disabled={busy || !!(proposal?.fragment && stale)} className="space-y-2">
            {!proposal?.fragment && <div className="flex gap-1">
              <button className={button} aria-pressed={!advice} onClick={() => setAdvice(false)}>Правка</button>
              <button className={button} aria-pressed={advice} onClick={() => setAdvice(true)}>Совет и варианты</button>
            </div>}
            <label className="block">
              {proposal?.fragment ? 'Уточнение к фрагменту' : proposal ? 'Уточнение к предложению' : 'Задание редактору'}
              <textarea ref={input} value={instruction} onChange={e => setInstruction(e.target.value)}
                maxLength={STUDIO_LIMITS.instruction} rows={3} placeholder="Например, начни с главного вывода"
                className="mt-1 w-full resize-y rounded border border-border bg-slate-900 p-2 text-sm text-white" />
            </label>
            <button className={primary} disabled={!instruction.trim()} onClick={() => submit()}>
              {advice ? 'Получить совет' : proposal ? 'Уточнить предложение' : 'Предложить текст'}
            </button>
          </fieldset>
          {failure && <div role="alert" className="space-y-2 text-amber-300">
            <p>{failure.message}</p>
            <p>Повтор использует прежний текст и может расходовать бюджет AI.</p>
            <button className={button} onClick={() => void send(failure.request)}>Повторить прежний запрос</button>
          </div>}
          {busy && <p role="status" className="flex items-center gap-2 text-accent"><Loader2 className="h-4 w-4 animate-spin" />Редактор отвечает...</p>}
          {last && <div aria-live="polite" className="space-y-2 whitespace-pre-wrap rounded border border-border bg-slate-950/70 p-3 [overflow-wrap:anywhere]">
            {turns.length > 1 && <details>
              <summary className="cursor-pointer text-slate-400">Предыдущие реплики</summary>
              {turns.slice(0, -1).map((turn, i) => <div key={i} className="my-2"><b>{turn.instruction}</b><p>{turn.summary}</p></div>)}
            </details>}
            <p className="font-medium text-slate-300">{last.instruction}</p>
            <h3 className="font-semibold text-accent">{reply?.advice ? 'Совет редактора' : 'Что изменилось'}</h3>
            <p className="text-white">{last.summary}</p>
            {reply?.notes.map((note, i) => <p key={i} className="text-slate-400">Стиль · {note}</p>)}
          </div>}
          {notice && <p role="status" className="text-emerald-300">{notice}</p>}
          {proposal && <section tabIndex={-1} ref={comparison} aria-label="Предложение AI"
            className="space-y-3 rounded border border-accent/35 bg-accent/5 p-3.5">
            <h3 className="flex items-center gap-1 font-semibold text-accent"><Sparkles className="h-4 w-4" />Предложение AI</h3>
            {proposal.summary !== last?.summary && <p>{proposal.summary}</p>}
            <p className="text-slate-400">Текст в редакторе не изменён. Проверьте факты.</p>
            {stale && <p role="alert" className="text-amber-300">Предложение устарело. Основа изменилась. {proposal.fragment ? 'Выделите фрагмент заново или сохраните копию.' : 'Повторите запрос по текущему тексту или сохраните копию.'}</p>}
            <DraftComparison stacked left={{ label: 'Было', content: proposal.base }}
              right={{ label: 'Предложено', content: { ...proposal.base, title: proposal.title, draftText: proposal.draftText } }} />
            {tooLong && <p role="alert" className="text-amber-300">Лимит хранения превышен. До 8000 символов с разметкой и 200 в заголовке. Текст не обрезан.</p>}
            <fieldset disabled={busy} className="flex min-w-0 flex-wrap gap-1">
              <button className={primary} disabled={!canWrite || !!stale || !!tooLong} onClick={() => void save(false)}>Принять</button>
              <button className={button} onClick={() => dismiss('Предложение отклонено.')}>Отклонить</button>
              {!(proposal.fragment && stale) && <>
                <button className={button} onClick={() => { setAdvice(false); input.current?.focus(); }}>Уточнить</button>
                <button className={button} disabled={proposal.action === 'draft' ? !canGenerate : !!proposal.action && !!stale && !draftText.trim()}
                  onClick={() => submit(proposal.action, true)}>
                  {stale ? 'Повторить на текущем тексте' : 'Предложить другой вариант'}
                </button>
              </>}
              <button className={button} disabled={!canWrite || !!tooLong} onClick={() => void save(true)}>Сохранить как отдельный черновик</button>
              {!proposal.fragment && <Variants variants={proposal.variants} onChoose={change => choose(change, proposal.variants)} />}
            </fieldset>
          </section>}
          {!proposal && variants && <fieldset disabled={busy} className="min-w-0 space-y-2">
            <legend className="font-semibold text-accent">Сохранённые варианты</legend>
            <Variants variants={variants} onChoose={change => choose(change, variants)} />
          </fieldset>}
          <p className="text-slate-400">В памяти этой карточки остаются последние {STUDIO_LIMITS.turns} пары реплик. При выходе из Студии они исчезнут.</p>
          {(last || failure) && <button disabled={busy} className={button} onClick={clear}>Очистить диалог</button>}
        </>
      )}
    </div>
  );
}
