import type { DraftContent, PostDraftBrief } from '@/lib/types';
import { TelegramHtmlPreview } from './TelegramHtmlPreview';

export const briefLabels: Record<keyof PostDraftBrief, string> = {
  topic: 'Тема', goal: 'Цель', audience: 'Аудитория', thesis: 'Тезис', angle: 'Угол',
  tone: 'Тон', desiredLength: 'Объём', requiredFacts: 'Факты', constraints: 'Ограничения',
  additionalInstructions: 'Пожелания',
};

type Side = { label: string; content: DraftContent };

export function DraftComparison({ left, right }: { left: Side; right: Side }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {[left, right].map(({ label, content }) => (
        <section key={label} className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
          <h4 className="font-semibold text-accent">{label}</h4>
          <p className="text-sm font-medium text-white">{content.title || 'Без заголовка'}</p>
          <TelegramHtmlPreview text={content.draftText} targetFormat={content.targetFormat} />
          <details>
            <summary className="cursor-pointer text-slate-300">Бриф и Telegram HTML</summary>
            <dl className="mt-2 space-y-1">
              {Object.entries(briefLabels).map(([key, name]) => {
                const value = content.brief[key as keyof PostDraftBrief];
                return value ? <div key={key}><dt className="text-slate-400">{name}</dt><dd>{value}</dd></div> : null;
              })}
            </dl>
            <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-950 p-2">{content.draftText}</pre>
          </details>
        </section>
      ))}
    </div>
  );
}
