import type {
  PostDraftTargetFormat,
  TelegramFormatIssue,
  TelegramTextInspection,
} from './types';

export const TELEGRAM_TEXT_LIMIT = 4096;
export const TELEGRAM_MEDIA_CAPTION_LIMIT = 1024;

export const TELEGRAM_ALLOWED_TAGS = [
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ins',
  's',
  'strike',
  'del',
  'code',
  'pre',
  'a',
  'blockquote',
  'tg-spoiler',
  'tg-emoji',
] as const;

export type TelegramSupportedTag = (typeof TELEGRAM_ALLOWED_TAGS)[number];

const ALLOWED_TAG_SET = new Set<string>(TELEGRAM_ALLOWED_TAGS);

export type TelegramHtmlNode =
  | {
      type: 'text';
      text: string;
    }
  | {
      type: 'tag';
      tag: TelegramSupportedTag;
      href?: string;
      expandable?: boolean;
      children: TelegramHtmlNode[];
    };

export interface TelegramHtmlParseResult {
  nodes: TelegramHtmlNode[];
  visibleText: string;
  issues: TelegramFormatIssue[];
}

export function getTelegramLimitForFormat(targetFormat: PostDraftTargetFormat): number {
  return targetFormat === 'media' ? TELEGRAM_MEDIA_CAPTION_LIMIT : TELEGRAM_TEXT_LIMIT;
}

export function decodeBasicHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos|nbsp);/g, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'amp') return '&';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'nbsp') return ' ';
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return match;
  });
}

export function isSafeTelegramHref(rawHref: string): boolean {
  const trimmed = decodeBasicHtmlEntities(rawHref).trim();
  if (!trimmed) return false;
  return /^(https?:\/\/|tg:\/\/)/i.test(trimmed);
}

function extractHrefAttribute(attrsRaw: string): { present: boolean; value: string | null } {
  const match = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrsRaw);
  if (!match) {
    if (/(?:^|\s)href(?:\s|$|=)/i.test(attrsRaw)) {
      return { present: true, value: '' };
    }
    return { present: false, value: null };
  }
  const value = match[1] ?? match[2] ?? match[3] ?? '';
  return { present: true, value: decodeBasicHtmlEntities(value).trim() };
}

function pushTextNode(nodes: TelegramHtmlNode[], rawText: string): void {
  if (!rawText) return;
  const decoded = decodeBasicHtmlEntities(rawText);
  const last = nodes[nodes.length - 1];
  if (last && last.type === 'text') {
    last.text += decoded;
  } else {
    nodes.push({ type: 'text', text: decoded });
  }
}

export function parseTelegramHtmlToAst(input: string): TelegramHtmlParseResult {
  const rootNodes: TelegramHtmlNode[] = [];
  const issues: TelegramFormatIssue[] = [];
  const stack: Array<{ tag: TelegramSupportedTag; nodes: TelegramHtmlNode[]; href?: string; expandable?: boolean }> = [];

  const currentChildren = (): TelegramHtmlNode[] =>
    stack.length > 0 ? stack[stack.length - 1].nodes : rootNodes;

  const tagRegex = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      pushTextNode(currentChildren(), input.slice(lastIndex, match.index));
    }
    lastIndex = tagRegex.lastIndex;

    const isClosing = match[1] === '/';
    const rawTag = match[2].toLowerCase();
    const attrsRaw = match[3] ?? '';
    const isSelfClosing = /\/\s*$/.test(attrsRaw);

    if (!ALLOWED_TAG_SET.has(rawTag)) {
      issues.push({
        code: 'unsupported_tag',
        tag: rawTag,
        message: `Тег <${isClosing ? '/' : ''}${rawTag}> не поддерживается в Telegram HTML`,
      });
      continue;
    }

    const tag = rawTag as TelegramSupportedTag;

    if (isClosing) {
      const top = stack[stack.length - 1];
      if (!top || top.tag !== tag) {
        issues.push({
          code: 'stray_closing_tag',
          tag,
          message: `Несогласованный или лишний закрывающий тег </${tag}>`,
        });
        continue;
      }
      const completed = stack.pop()!;
      const node: TelegramHtmlNode = {
        type: 'tag',
        tag: completed.tag,
        ...(completed.href ? { href: completed.href } : {}),
        ...(completed.expandable ? { expandable: true } : {}),
        children: completed.nodes,
      };
      currentChildren().push(node);
      continue;
    }

    let safeHref: string | undefined;
    if (tag === 'a') {
      const hrefAttr = extractHrefAttribute(attrsRaw);
      if (!hrefAttr.present || !hrefAttr.value) {
        issues.push({
          code: 'empty_href',
          tag,
          message: 'У ссылки <a> отсутствует непустой атрибут href',
        });
      } else if (!isSafeTelegramHref(hrefAttr.value)) {
        issues.push({
          code: 'unsafe_href',
          tag,
          message: 'Допустимы только ссылки http://, https:// или tg://',
        });
      } else {
        safeHref = hrefAttr.value;
      }
    }

    const expandable = tag === 'blockquote' && /(?:^|\s)expandable(?:\s|=|$)/i.test(attrsRaw);

    if (isSelfClosing) {
      currentChildren().push({
        type: 'tag',
        tag,
        ...(safeHref ? { href: safeHref } : {}),
        ...(expandable ? { expandable: true } : {}),
        children: [],
      });
    } else {
      stack.push({
        tag,
        nodes: [],
        href: safeHref,
        expandable,
      });
    }
  }

  if (lastIndex < input.length) {
    pushTextNode(currentChildren(), input.slice(lastIndex));
  }

  while (stack.length > 0) {
    const unclosed = stack.pop()!;
    issues.push({
      code: 'unclosed_tag',
      tag: unclosed.tag,
      message: `Незакрытый тег <${unclosed.tag}>`,
    });
    currentChildren().push({
      type: 'tag',
      tag: unclosed.tag,
      ...(unclosed.href ? { href: unclosed.href } : {}),
      ...(unclosed.expandable ? { expandable: true } : {}),
      children: unclosed.nodes,
    });
  }

  const collectVisible = (nodes: TelegramHtmlNode[]): string =>
    nodes
      .map(node => (node.type === 'text' ? node.text : collectVisible(node.children)))
      .join('');

  return {
    nodes: rootNodes,
    visibleText: collectVisible(rootNodes),
    issues,
  };
}

export function inspectTelegramPostText(
  text: string,
  targetFormat: PostDraftTargetFormat,
): TelegramTextInspection {
  const normalized = typeof text === 'string' ? text : '';
  const parsed = parseTelegramHtmlToAst(normalized);
  const limit = getTelegramLimitForFormat(targetFormat);
  const visibleLength = parsed.visibleText.length;
  return {
    rawLength: normalized.length,
    visibleLength,
    limit,
    targetFormat,
    remainingChars: limit - visibleLength,
    fitsLimit: visibleLength <= limit,
    isValidHtml: parsed.issues.length === 0,
    issues: parsed.issues,
  };
}

export function wrapTextSelectionWithTag(
  text: string,
  start: number,
  end: number,
  openTag: string,
  closeTag: string,
  placeholder = 'текст',
): { nextText: string; selectionStart: number; selectionEnd: number } {
  const safeStart = Math.max(0, Math.min(start, text.length));
  const safeEnd = Math.max(safeStart, Math.min(end, text.length));
  const selected = text.slice(safeStart, safeEnd) || placeholder;
  const inserted = `${openTag}${selected}${closeTag}`;
  const nextText = `${text.slice(0, safeStart)}${inserted}${text.slice(safeEnd)}`;
  const selectionStart = safeStart + openTag.length;
  const selectionEnd = selectionStart + selected.length;
  return { nextText, selectionStart, selectionEnd };
}

function astNodesToMarkdown(nodes: readonly TelegramHtmlNode[]): string {
  return nodes
    .map(node => {
      if (node.type === 'text') return node.text;
      const inner = astNodesToMarkdown(node.children);
      switch (node.tag) {
        case 'b':
        case 'strong':
          return `**${inner}**`;
        case 'i':
        case 'em':
          return `*${inner}*`;
        case 'u':
        case 'ins':
          return `__${inner}__`;
        case 's':
        case 'strike':
        case 'del':
          return `~~${inner}~~`;
        case 'code':
          return `\`${inner}\``;
        case 'pre':
          return `\n\`\`\`\n${inner.replace(/^`|`$/g, '')}\n\`\`\`\n`;
        case 'blockquote':
          return inner
            .split(/\r?\n/)
            .map(line => `> ${line}`)
            .join('\n');
        case 'tg-spoiler':
          return `||${inner}||`;
        case 'a':
          return node.href ? `[${inner}](${node.href})` : inner;
        default:
          return inner;
      }
    })
    .join('');
}

export function telegramHtmlToMarkdown(html: string): string {
  const normalized = typeof html === 'string' ? html : '';
  if (!normalized.trim()) return '';
  const { nodes } = parseTelegramHtmlToAst(normalized);
  return astNodesToMarkdown(nodes).trim();
}
