'use client';

import React, { useMemo } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  inspectTelegramPostText,
  parseTelegramHtmlToAst,
  type TelegramHtmlNode,
} from '@/lib/telegram-post-limits';
import type { PostDraftTargetFormat } from '@/lib/types';

function renderAstNodes(nodes: readonly TelegramHtmlNode[], keyPrefix: string): React.ReactNode {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    if (node.type === 'text') {
      return <React.Fragment key={key}>{node.text}</React.Fragment>;
    }
    const children = renderAstNodes(node.children, key);
    switch (node.tag) {
      case 'b':
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-white">
            {children}
          </strong>
        );
      case 'i':
      case 'em':
        return (
          <em key={key} className="italic">
            {children}
          </em>
        );
      case 'u':
      case 'ins':
        return (
          <span key={key} className="underline">
            {children}
          </span>
        );
      case 's':
      case 'strike':
      case 'del':
        return (
          <span key={key} className="line-through text-slate-400">
            {children}
          </span>
        );
      case 'code':
        return (
          <code
            key={key}
            className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[12px] text-amber-200"
          >
            {children}
          </code>
        );
      case 'pre':
        return (
          <pre
            key={key}
            className="my-1.5 overflow-x-auto rounded border border-border bg-slate-950 p-2 font-mono text-xs text-slate-200"
          >
            {children}
          </pre>
        );
      case 'blockquote':
        return (
          <blockquote
            key={key}
            className="my-1.5 border-l-2 border-accent/60 pl-2.5 text-slate-300"
          >
            {node.expandable && (
              <span className="mb-0.5 block text-[10px] uppercase tracking-wide text-accent">
                Сворачиваемая цитата
              </span>
            )}
            {children}
          </blockquote>
        );
      case 'tg-spoiler':
        return (
          <span
            key={key}
            title="Скрытый текст (спойлер Telegram)"
            className="rounded border border-dashed border-slate-500/60 bg-slate-700/80 px-1 text-slate-200"
          >
            {children}
          </span>
        );
      case 'a':
        if (node.href) {
          return (
            <a
              key={key}
              href={node.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline break-all hover:opacity-90"
            >
              {children}
            </a>
          );
        }
        return (
          <span key={key} className="text-rose-300 underline decoration-dotted">
            {children}
          </span>
        );
      default:
        return <React.Fragment key={key}>{children}</React.Fragment>;
    }
  });
}

export interface TelegramHtmlPreviewProps {
  text: string;
  targetFormat: PostDraftTargetFormat;
  channelTitle?: string | null;
  showLength?: boolean;
  scrollable?: boolean;
}

export function TelegramHtmlPreview({
  text,
  targetFormat,
  channelTitle,
  showLength,
  scrollable = false,
}: TelegramHtmlPreviewProps) {
  const parsed = useMemo(() => parseTelegramHtmlToAst(text), [text]);
  const inspection = useMemo(
    () => inspectTelegramPostText(text, targetFormat),
    [text, targetFormat],
  );

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border bg-slate-950/90 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2 text-xs">
          <span className="min-w-0 truncate font-semibold text-accent">
            {channelTitle ? `Канал: ${channelTitle}` : 'Превью Telegram'}
          </span>
          <span className="shrink-0 whitespace-nowrap rounded bg-slate-900 px-2 py-0.5 text-[11px] text-slate-400">
            {targetFormat === 'media' ? 'Пост с медиа (до 1024)' : 'Текстовый пост (до 4096)'}
          </span>
        </div>

        {targetFormat === 'media' && (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-900/70 px-3 py-5 text-center text-xs text-slate-500">
            Место для обложки / фото / видео (подпись отображается ниже)
          </div>
        )}

        <div
          aria-label="Превью текста Telegram"
          className={`whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-slate-100 ${
            scrollable ? 'min-h-[300px] max-h-[440px] overflow-y-auto pr-1' : 'min-h-[120px]'
          }`}
        >
          {text.trim().length > 0 ? (
            renderAstNodes(parsed.nodes, 'tg')
          ) : (
            <span className="text-slate-500">Текст поста пока пуст...</span>
          )}
        </div>
      </div>

      {showLength && <p className={`text-xs ${inspection.fitsLimit ? 'text-slate-400' : 'text-amber-300'}`}>
        Telegram · {inspection.visibleLength} / {inspection.limit} видимых символов (UTF-16).
        {!inspection.fitsLimit && ' Для отправки сократите текст.'}
        {' '}С разметкой · {text.length} / 8000.
      </p>}
      {!inspection.isValidHtml && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1"
        >
          <div className="flex items-center gap-1.5 font-semibold text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Предупреждения разметки Telegram HTML ({inspection.issues.length})</span>
          </div>
          <ul className="list-disc pl-4 space-y-0.5">
            {inspection.issues.map((issue, idx) => (
              <li key={`${issue.code}-${idx}`}>{issue.message}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
