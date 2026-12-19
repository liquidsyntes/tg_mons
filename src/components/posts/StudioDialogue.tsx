'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { aiRequest, type AiRequestSession } from '@/lib/ai-request';
import {
  STUDIO_ACTIONS, STUDIO_LIMITS, type PostDraftBrief, type PostDraftTargetFormat,
  type PostStudioDraftAiResult, type PostStudioTransformAiResult, type StudioAdvice, type StudioTurn,
} from '@/lib/types';
import type { StudioSessionState } from './PostSelectionContext';

interface DialogueProps {
  scope: StudioSessionState['scope'];
  draftId: number | null;
  draftText: string;
  targetFormat: PostDraftTargetFormat;
  brief: PostDraftBrief;
  referencePostIds: number[];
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

type Proposal = PostStudioDraftAiResult | PostStudioTransformAiResult;
type RequestSnapshot = { path: 'draft' | 'transform'; body: string; instruction: string; advice: boolean };
const button = 'rounded border border-border px-2 py-1.5 text-slate-200 hover:border-accent/60 aria-pressed:border-accent aria-pressed:text-accent disabled:opacity-50';
const primary = 'w-full rounded bg-accent px-2 py-2 font-bold text-slate-950 hover:opacity-90 disabled:opacity-50';

export function StudioDialogue({ scope, draftId, draftText, targetFormat, brief, referencePostIds }: DialogueProps) {
  const [tools, setTools] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [advice, setAdvice] = useState(false);
  const [turns, setTurns] = useState<StudioTurn[]>([]);
  const [proposal, setProposal] = useState<Proposal>();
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
    setTools(false);
    setFailure(undefined);
    try {
      const headers = new Headers({ 'Content-Type': 'application/json', 'X-Studio-User': String(scope?.userId ?? null) });
      if (scope) headers.set('X-Niche-Id', String(scope.nicheId));
      const response = await aiRequest('/api/ai/post-studio/' + request.path, {
        method: 'POST', headers, body: request.body, signal: controller.signal,
      }, pending.current);
      const data: { result?: Proposal | StudioAdvice; error?: string; code?: string } | null = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (response.status === 401 || data?.code === 'studio_scope_changed') {
        clear();
        setAccessLost(true);
        return;
      }
      const result = data?.result;
      if (!response.ok || !result || (request.advice ? !('kind' in result && result.kind === 'advice') : !('draftText' in result))) {
        throw new Error(data?.error || (response.status === 429 ? 'Достигнут лимит AI' : 'Не удалось получить ответ редактора'));
      }
      if ('draftText' in result) setProposal(result);
      setReply({ advice: request.advice, notes: result.channelVoiceNotes ?? [] });
      const summary = result.summary || 'Подготовлен черновик по брифу.';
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

  function submit(action?: 'draft' | keyof typeof STUDIO_ACTIONS) {
    const generate = action === 'draft';
    const ask = !action && advice;
    const body = JSON.stringify({
      draftId: draftId ?? undefined, draftText, targetFormat, brief, dialogue: turns, proposal: proposal?.draftText,
      ...(generate ? { referencePostIds } : action ? { action } : { instruction: instruction.trim(), mode: ask ? 'advice' : 'edit' }),
    });
    void send({
      path: generate ? 'draft' : 'transform', body, advice: ask,
      instruction: generate ? 'Сгенерировать черновик' : action ? STUDIO_ACTIONS[action] : instruction.trim(),
    });
  }

  if (accessLost) return <p role="alert">Доступ к материалам или сеансу изменился. Откройте Студию заново.</p>;
  const last = turns.at(-1);
  const canGenerate = brief.topic?.trim() || referencePostIds.length;
  return (
    <div className="space-y-3 text-xs leading-relaxed">
      <div className="grid grid-cols-2 gap-1">
        <button className={button} aria-pressed={!tools} onClick={() => setTools(false)}>Диалог</button>
        <button className={button} aria-pressed={tools} onClick={() => setTools(true)}>Инструменты</button>
      </div>
      <p className="text-slate-400">Отправка задания, генерация и быстрые правки расходуют бюджет AI.</p>
      {tools ? (
        <fieldset disabled={busy} className="space-y-3">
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
          <fieldset disabled={busy} className="space-y-2">
            <div className="flex gap-1">
              <button className={button} aria-pressed={!advice} onClick={() => setAdvice(false)}>Правка</button>
              <button className={button} aria-pressed={advice} onClick={() => setAdvice(true)}>Совет и варианты</button>
            </div>
            <label className="block">
              {proposal ? 'Уточнение к предложению' : 'Задание редактору'}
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
          {last && <div aria-live="polite" className="space-y-2 whitespace-pre-wrap">
            {turns.length > 1 && <details>
              <summary className="cursor-pointer text-slate-400">Предыдущие реплики</summary>
              {turns.slice(0, -1).map((turn, i) => <div key={i} className="my-2"><b>{turn.instruction}</b><p>{turn.summary}</p></div>)}
            </details>}
            <p className="font-medium text-slate-300">{last.instruction}</p>
            <h3 className="font-semibold text-accent">{reply?.advice ? 'Совет редактора' : 'Что изменилось'}</h3>
            <p className="text-white">{last.summary}</p>
            {reply?.notes.map((note, i) => <p key={i} className="text-slate-400">Стиль · {note}</p>)}
          </div>}
          {proposal && <section className="space-y-2 rounded border border-accent/30 bg-accent/5 p-2">
            <h3 className="flex items-center gap-1 font-semibold text-accent"><Sparkles className="h-4 w-4" />Предложение AI</h3>
            <p className="text-slate-400">Текст в редакторе не изменён. Проверьте факты.</p>
            {'title' in proposal && <b>{proposal.title}</b>}
            <p className="whitespace-pre-wrap text-sm text-white">{proposal.draftText}</p>
            {proposal.hooks.length > 0 && <h4 className="font-semibold">Варианты начала</h4>}
            {proposal.hooks.map((text, i) => <p key={i}>{text}</p>)}
            {proposal.ctas.length > 0 && <h4 className="font-semibold">Варианты концовки</h4>}
            {proposal.ctas.map((text, i) => <p key={i}>{text}</p>)}
            {'alternatives' in proposal && proposal.alternatives.map((alt, i) => (
              <details key={i}><summary className="cursor-pointer">{alt.angle} · {alt.title}</summary>{alt.draftText}</details>
            ))}
            {'checklist' in proposal && proposal.checklist.map((text, i) => <p key={i}>Проверить · {text}</p>)}
          </section>}
          <p className="text-slate-400">В памяти этой карточки остаются последние {STUDIO_LIMITS.turns} пары реплик. При выходе из Студии они исчезнут.</p>
          {(last || failure) && <button disabled={busy} className={button} onClick={clear}>Очистить диалог</button>}
        </>
      )}
    </div>
  );
}
