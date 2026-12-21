import { decodeBasicHtmlEntities, inspectTelegramPostText, parseTelegramHtmlToAst } from './telegram-post-limits';
import { STUDIO_LIMITS, type PostDraftTargetFormat, type StudioFragmentResult, type StudioSelection } from './types';

// Textarea normalizes CRLF and bare CR to LF. Keep offsets in the original string.
export function studioSelection(text: string, start: number, end: number): StudioSelection {
  for (const match of text.matchAll(/\r\n/g)) {
    if (match.index < start) start++;
    if (match.index < end) end++;
  }
  return { start, end };
}

export function parseStudioSelection(text: string, range: unknown): { selection: StudioSelection } | { error: string } {
  if (!range || typeof range !== 'object' || !('start' in range) || !('end' in range) ||
      Object.keys(range).length !== 2 || typeof range.start !== 'number' || typeof range.end !== 'number' ||
      !Number.isInteger(range.start) || !Number.isInteger(range.end) ||
      range.start < 0 || range.start >= range.end || range.end > text.length) {
    return { error: 'Выделите непустой фрагмент текста заново.' };
  }
  const { start, end } = range;
  if (/[\uD800-\uDFFF]/u.test(text)) return { error: 'Исправьте повреждённый символ и выделите текст заново.' };
  // A partial tag would be plain text to the AST parser. Check boundaries on the full source first.
  const tokens = /<[^<>]*>|[<]|&(?:#(?:x[\da-f]+|\d+)|[a-z][\da-z]*);|[\uD800-\uDBFF][\uDC00-\uDFFF]/gi;
  let inLink = false;
  for (const { 0: token, index: left } of text.matchAll(tokens)) {
    const right = left + token.length;
    if (token.startsWith('<')) {
      if (!/^<\/?[a-z][\w-]*(?:\s+(?:"[^"]*"|'[^']*'|[^"'])*)?>$/i.test(token) || /\/>$/.test(token)) {
        return { error: 'Исправьте тег Telegram HTML и выделите текст заново.' };
      }
      if (/^<a\b/i.test(token)) {
        if (inLink) return { error: 'Уберите вложенную ссылку и выделите текст заново.' };
        inLink = true;
      } else if (/^<\/a>/i.test(token)) inLink = false;
    } else if (token.startsWith('&')) {
      const decoded = decodeBasicHtmlEntities(token);
      if (decoded === token || /[\uD800-\uDFFF]/u.test(decoded)) return { error: 'Исправьте HTML-сущность и выделите текст заново.' };
    }
    if ((left < start && start < right) || (left < end && end < right)) {
      return { error: 'Измените выделение. Символ, тег с атрибутами или HTML-сущность должны входить целиком.' };
    }
  }
  const fragment = parseTelegramHtmlToAst(text.slice(start, end));
  if (fragment.issues.length || parseTelegramHtmlToAst(text).issues.length) {
    return { error: 'Проверьте Telegram HTML. Выделите текст внутри тегов или включите оба парных тега.' };
  }
  if (!fragment.visibleText.trim()) return { error: 'Выделите фрагмент с видимым текстом.' };
  return { selection: { start, end } };
}

export function buildStudioFragment(text: string, selection: StudioSelection, format: PostDraftTargetFormat, raw: unknown):
  { result: StudioFragmentResult; draftText: string; inspection: ReturnType<typeof inspectTelegramPostText> } | { error: string } {
  if (!raw || typeof raw !== 'object' || !('replacement' in raw) || typeof raw.replacement !== 'string' ||
      !('summary' in raw) || typeof raw.summary !== 'string' || !raw.summary.trim() || raw.summary.length > STUDIO_LIMITS.summary ||
      'draftText' in raw || raw.replacement.includes('\0')) {
    return { error: 'Некорректный ответ редактора. Исходный текст не изменён.' };
  }
  const { replacement, summary } = raw;
  const { start, end } = selection;
  const draftText = text.slice(0, start) + replacement + text.slice(end);
  if (draftText.length > 8000) return { error: 'Предложение превышает лимит хранения в 8000 символов с разметкой.' };
  const check = parseStudioSelection(draftText, { start, end: start + replacement.length });
  if ('error' in check) return { error: 'AI вернул пустую или некорректную замену. Исходный текст не изменён.' };
  const inspection = inspectTelegramPostText(draftText, format);
  if (!inspection.fitsLimit) return { error: `После замены превышен лимит Telegram в ${inspection.limit} символов.` };
  return { result: { replacement, summary }, draftText, inspection };
}
