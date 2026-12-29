import type { DraftContent, PostDraftBrief } from '@/lib/types';
import { TelegramHtmlPreview } from './TelegramHtmlPreview';

export const briefLabels: Record<keyof PostDraftBrief, string> = {
  topic: 'Тема', goal: 'Цель', audience: 'Аудитория', thesis: 'Тезис', angle: 'Угол',
  tone: 'Тон', desiredLength: 'Объём', requiredFacts: 'Факты', constraints: 'Ограничения',
  additionalInstructions: 'Пожелания',
};

type Side = { label: string; content: DraftContent };

function changedText(before: string, after: string) {
  const a = Array.from(before);
  const b = Array.from(after);
  const limit = Math.min(a.length, b.length);
  let start = 0;
  let end = 0;
  while (start < limit && a[start] === b[start]) start++;
  while (end < limit - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return [a, b].map((chars, index) => (
    <pre key={index} className="mt-2 whitespace-pre-wrap rounded bg-slate-950 p-2">
      {chars.slice(0, start).join('')}
      <mark className={index ? 'bg-emerald-900 text-emerald-100' : 'bg-rose-900 text-rose-100'}>
        {chars.slice(start, chars.length - end).join('')}
      </mark>
      {chars.slice(chars.length - end).join('')}
    </pre>
  ));
}

export function DraftComparison({ left, right, stacked = false }: { left: Side; right: Side; stacked?: boolean }) {
  const changes = stacked ? changedText(left.content.draftText, right.content.draftText) : null;
  return (
    <div className={stacked ? 'grid gap-3 md:grid-cols-2' : 'grid gap-3 sm:grid-cols-2'}>
      {[left, right].map(({ label, content }, index) => (
        <section key={label} className="min-w-0 space-y-2 rounded border border-border bg-slate-950/60 p-3 [overflow-wrap:anywhere]">
          <h4 className="font-semibold text-accent">{label}</h4>
          <p className="text-sm font-medium text-white">{content.title || 'Без заголовка'}</p>
          <TelegramHtmlPreview text={content.draftText} targetFormat={content.targetFormat} showLength={stacked} />
          <details>
            <summary className="cursor-pointer text-slate-300">{stacked ? 'Изменения в HTML и бриф' : 'Бриф и Telegram HTML'}</summary>
            <dl className="mt-2 space-y-1">
              {Object.entries(briefLabels).map(([key, name]) => {
                const value = content.brief[key as keyof PostDraftBrief];
                return value ? <div key={key}><dt className="text-slate-400">{name}</dt><dd>{value}</dd></div> : null;
              })}
            </dl>
            {changes?.[index] ?? <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-950 p-2">{content.draftText}</pre>}
          </details>
        </section>
      ))}
    </div>
  );
}
