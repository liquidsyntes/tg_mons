import { describe, expect, it } from 'vitest';
import {
  TELEGRAM_MEDIA_CAPTION_LIMIT,
  TELEGRAM_TEXT_LIMIT,
  getTelegramLimitForFormat,
  inspectTelegramPostText,
  isSafeTelegramHref,
  parseTelegramHtmlToAst,
  telegramHtmlToMarkdown,
  wrapTextSelectionWithTag,
} from '../telegram-post-limits';

describe('telegram-post-limits', () => {
  it('returns correct limits per target format', () => {
    expect(getTelegramLimitForFormat('text')).toBe(TELEGRAM_TEXT_LIMIT);
    expect(getTelegramLimitForFormat('media')).toBe(TELEGRAM_MEDIA_CAPTION_LIMIT);
  });

  it('calculates UTF-16 visible length excluding tags and decoding HTML entities', () => {
    const html = '<b>Привет &amp; мир</b>\n<a href="https://t.me/test">ссылка</a>';
    const inspection = inspectTelegramPostText(html, 'text');
    expect(inspection.visibleLength).toBe('Привет & мир\nссылка'.length);
    expect(inspection.fitsLimit).toBe(true);
    expect(inspection.isValidHtml).toBe(true);
    expect(inspection.issues).toEqual([]);
  });

  it('flags media caption overflow cleanly', () => {
    const longText = 'а'.repeat(1025);
    const mediaInspection = inspectTelegramPostText(longText, 'media');
    expect(mediaInspection.fitsLimit).toBe(false);
    expect(mediaInspection.remainingChars).toBe(-1);

    const textInspection = inspectTelegramPostText(longText, 'text');
    expect(textInspection.fitsLimit).toBe(true);
  });

  it('detects unsupported tags, unclosed tags and stray closing tags without crashing', () => {
    const html = '<div>Текст</div><p>абзац</p><b>незакрыто</i>';
    const inspection = inspectTelegramPostText(html, 'text');
    expect(inspection.isValidHtml).toBe(false);
    expect(inspection.issues.map(i => i.code)).toEqual([
      'unsupported_tag',
      'unsupported_tag',
      'unsupported_tag',
      'unsupported_tag',
      'stray_closing_tag',
      'unclosed_tag',
    ]);
    expect(inspection.visibleLength).toBe('Текстабзацнезакрыто'.length);
  });

  it('rejects javascript: and data: hrefs while allowing https and tg links', () => {
    expect(isSafeTelegramHref('https://example.com')).toBe(true);
    expect(isSafeTelegramHref('http://example.com')).toBe(true);
    expect(isSafeTelegramHref('tg://resolve?domain=durov')).toBe(true);
    expect(isSafeTelegramHref('javascript:alert(1)')).toBe(false);
    expect(isSafeTelegramHref('data:text/html,<script>1</script>')).toBe(false);

    const parsed = parseTelegramHtmlToAst('<a href="javascript:alert(1)">клик</a>');
    expect(parsed.issues.map(i => i.code)).toContain('unsafe_href');
    const tagNode = parsed.nodes[0];
    expect(tagNode).toMatchObject({ type: 'tag', tag: 'a' });
    if (tagNode && tagNode.type === 'tag') {
      expect(tagNode.href).toBeUndefined();
    }
  });

  it('supports expandable blockquote and tg-spoiler AST nodes', () => {
    const parsed = parseTelegramHtmlToAst(
      '<blockquote expandable>Цитата</blockquote> <tg-spoiler>секрет</tg-spoiler>',
    );
    expect(parsed.issues).toEqual([]);
    expect(parsed.nodes[0]).toMatchObject({ type: 'tag', tag: 'blockquote', expandable: true });
    expect(parsed.nodes[2]).toMatchObject({ type: 'tag', tag: 'tg-spoiler' });
  });

  it('wraps selected text or placeholder with formatting tags', () => {
    const wrapped = wrapTextSelectionWithTag('Привет мир', 7, 10, '<b>', '</b>');
    expect(wrapped.nextText).toBe('Привет <b>мир</b>');
    expect(wrapped.selectionStart).toBe(10);
    expect(wrapped.selectionEnd).toBe(13);

    const empty = wrapTextSelectionWithTag('Начало ', 7, 7, '<i>', '</i>');
    expect(empty.nextText).toBe('Начало <i>текст</i>');
  });

  it('converts Telegram HTML AST into Markdown cleanly', () => {
    const md = telegramHtmlToMarkdown(
      '<b>Заголовок</b>\n<i>Курсив</i> и <tg-spoiler>тайна</tg-spoiler>\n<blockquote>Строка 1\nСтрока 2</blockquote>\n<a href="https://t.me/demo">Канал</a>',
    );
    expect(md).toBe(
      '**Заголовок**\n*Курсив* и ||тайна||\n> Строка 1\n> Строка 2\n[Канал](https://t.me/demo)',
    );
  });
});
