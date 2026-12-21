import { describe, expect, it } from 'vitest';
import { buildStudioFragment, parseStudioSelection, studioSelection } from '../studio-fragment';

describe('Studio fragment', () => {
  const result = { replacement: 'Лучше', summary: 'Правка' };
  it.each([
    ['Слово в начале', 'Слово', 'Лучше в начале'],
    ['Слово в конце', 'конце', 'Слово в Лучше'],
    ['  Слово\n<b>Слово</b>  \n', 'Слово', '  Слово\n<b>Лучше</b>  \n'],
    ['до\nодин\n\nдва\nпосле', 'один\n\nдва', 'до\nЛучше\nпосле'],
    ['<a href="https://example.org"><b>😀 &amp; я</b></a>', '😀 &amp; я', '<a href="https://example.org"><b>Лучше</b></a>'],
    ['<i>Я <b>тут</b>!</i>', '<b>тут</b>', '<i>Я Лучше!</i>'],
  ])('preserves every code unit around %s', (text, selected, expected) => {
    const start = text.lastIndexOf(selected);
    const range = { start, end: start + selected.length };
    expect(parseStudioSelection(text, range)).toEqual({ selection: range });
    expect(buildStudioFragment(text, range, 'text', result)).toMatchObject({ draftText: expected });
  });

  it('maps normalized textarea offsets back to the stored text', () => {
    const text = '😀\r\nA\r\nB\r\n';
    const range = studioSelection(text, 3, 6);
    expect(text.slice(range.start, range.end)).toBe('A\r\nB');
  });

  it.each([
    ['😀', 0, 1], ['😀!', 1, 3], ['<b>да</b>', 1, 2], ['<b>да</b>', 0, 5],
    ['<b>да</b>', 3, 9], ['<i>да</i><i>нет</i>', 3, 13],
    ['<a href="https://example.org">да</a>', 9, 15],
    ['&amp;', 1, 4], ['&#123;', 0, 2], ['&#x1f600;', 3, 9], [' <b> </b>', 0, 9],
    ['<b>без конца', 3, 6], ['abc', -1, 2], ['abc', 2, 2], ['abc', 2, 1], ['abc', 0, 4], ['abc', 0, 1.5],
  ] as const)('rejects unsafe selection in %s [%i, %i)', (text, start, end) => {
    expect(parseStudioSelection(text, { start, end })).toHaveProperty('error');
  });

  it('rejects a link inside an existing link even when both are individually balanced', () => {
    const text = '<a href="https://example.org">тут</a>';
    const start = text.indexOf('тут');
    expect(buildStudioFragment(text, { start, end: start + 3 }, 'text', {
      ...result, replacement: '<a href="https://example.org">там</a>',
    })).toHaveProperty('error');
  });

  it.each(['', ' ', '&#xD800;', '&unknown;', '<b/>нет', '<i></i>', '&nbsp;', '\ud800', '<b', '</b>текст<b>', '<a href="javascript:x">да</a>', '<div>нет</div>'])(
    'rejects invalid replacement %j', replacement => {
      expect(buildStudioFragment('<b>да</b>', { start: 3, end: 5 }, 'text', { ...result, replacement })).toHaveProperty('error');
    },
  );

  it.each([['media', 1024], ['text', 4096]] as const)('checks the entire %s post after decoding', (format, limit) => {
    const text = 'я' + 'z'.repeat(limit - 2);
    const replace = (replacement: string) => buildStudioFragment(text, { start: 0, end: 1 }, format, { ...result, replacement });
    expect(replace('<b>😀</b>')).toHaveProperty('draftText');
    expect(replace('😀&amp;')).toHaveProperty('error', expect.stringContaining(String(limit)));
  });

  it('enforces raw storage length separately', () => {
    const text = 'я' + '&amp;'.repeat(1599);
    const replace = (replacement: string) => buildStudioFragment(text, { start: 0, end: 1 }, 'text', { ...result, replacement });
    expect(replace('12345')).toHaveProperty('draftText');
    expect(replace('123456')).toHaveProperty('error', expect.stringContaining('8000'));
  });
});
