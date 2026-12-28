import { describe, it, expect } from 'vitest';
import {
  cn,
  formatNumber,
  formatPercent,
  formatLocalePercent,
  formatDelta,
  serializeBigInt,
  formatRelativeTime,
  parsePositiveIntId,
} from '@/lib/utils';
import { parsePositiveIntId as draftParsePositiveIntId } from '@/lib/post-drafts';
import { parsePositiveNicheId } from '@/lib/user-niches';

describe('cn', () => {
  it('joins truthy class names with a single space', () => {
    expect(cn('text-xs', 'font-mono', 'px-2')).toBe('text-xs font-mono px-2');
  });

  it('filters false, null, undefined and empty strings', () => {
    expect(cn('flex', false, null, undefined, '', 'items-center')).toBe('flex items-center');
  });

  it('returns an empty string when no truthy classes are provided', () => {
    expect(cn()).toBe('');
    expect(cn(false, null, undefined, '')).toBe('');
  });
});

describe('formatNumber', () => {
  it('formats positive numbers with ru-RU locale', () => {
    expect(formatNumber(1234567)).toBe('1\u00A0234\u00A0567'); // ru-RU uses NBSP (U+00A0)
  });

  it('returns н/д for null', () => {
    expect(formatNumber(null)).toBe('н/д');
  });

  it('returns н/д for undefined', () => {
    expect(formatNumber(undefined)).toBe('н/д');
  });

  it('returns н/д for NaN and Infinity, and supports custom fallback', () => {
    expect(formatNumber(NaN)).toBe('н/д');
    expect(formatNumber(Infinity)).toBe('н/д');
    expect(formatNumber(-Infinity)).toBe('н/д');
    expect(formatNumber(null, 'нет данных')).toBe('нет данных');
  });

  it('formats zero', () => {
    expect(formatNumber(0)).toBe('0');
  });
});

describe('formatPercent', () => {
  it('formats positive with + sign', () => {
    expect(formatPercent(5.2)).toBe('+5.2%');
  });

  it('formats negative without + sign', () => {
    expect(formatPercent(-3.1)).toBe('-3.1%');
  });

  it('returns н/д for null, Infinity and supports custom fallback', () => {
    expect(formatPercent(null)).toBe('н/д');
    expect(formatPercent(Infinity)).toBe('н/д');
    expect(formatPercent(null, false, 1, 'нет данных')).toBe('нет данных');
  });

  it('respects decimals parameter', () => {
    expect(formatPercent(12.3456, true, 2)).toBe('+12.35%');
  });

  it('hides sign when includeSign=false', () => {
    expect(formatPercent(5, false)).toBe('5.0%');
  });
});

describe('formatLocalePercent', () => {
  it('formats percent using ru-RU locale without trailing zeros', () => {
    expect(formatLocalePercent(4.5)).toBe('4,5%');
    expect(formatLocalePercent(5)).toBe('5%');
    expect(formatLocalePercent(-2.5)).toBe('-2,5%');
    expect(formatLocalePercent(null)).toBe('нет данных');
    expect(formatLocalePercent(Infinity)).toBe('нет данных');
  });
});

describe('formatDelta', () => {
  it('returns pos direction for positive abs', () => {
    const result = formatDelta(100, 5.0);
    expect(result.direction).toBe('pos');
    expect(result.text).toContain('+');
  });

  it('returns neg direction for negative abs', () => {
    const result = formatDelta(-50, -2.5);
    expect(result.direction).toBe('neg');
    expect(result.text).toContain('-');
  });

  it('returns zero direction for zero abs', () => {
    const result = formatDelta(0, 0);
    expect(result.direction).toBe('zero');
  });

  it('returns na direction for null abs', () => {
    const result = formatDelta(null, null);
    expect(result.direction).toBe('na');
    expect(result.text).toBe('н/д');
  });
});

describe('serializeBigInt', () => {
  it('converts bigint to string', () => {
    const data = { id: BigInt(123), name: 'test' };
    const result = serializeBigInt(data);
    expect(result.id).toBe('123');
    expect(typeof result.id).toBe('string');
  });

  it('handles nested bigint in arrays', () => {
    const data = { items: [BigInt(1), BigInt(2)] };
    const result = serializeBigInt(data);
    expect(result.items).toEqual(['1', '2']);
  });

  it('preserves regular numbers', () => {
    const data = { count: 42, value: 3.14 };
    const result = serializeBigInt(data);
    expect(result.count).toBe(42);
    expect(result.value).toBe(3.14);
  });
});

describe('formatRelativeTime', () => {
  it('returns "Никогда" for null', () => {
    expect(formatRelativeTime(null)).toBe('Никогда');
  });

  it('returns "Никогда" for undefined', () => {
    expect(formatRelativeTime(undefined)).toBe('Никогда');
  });

  it('returns "только что" for very recent', () => {
    const now = new Date().toISOString();
    expect(formatRelativeTime(now)).toBe('только что');
  });

  it('returns minutes for recent past', () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60000).toISOString();
    expect(formatRelativeTime(fiveMinAgo)).toBe('5 мин назад');
  });

  it('returns hours for older', () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 3600000).toISOString();
    expect(formatRelativeTime(threeHoursAgo)).toBe('3 ч назад');
  });
});

describe('parsePositiveIntId', () => {
  it.each([
    [1, 1],
    ['1', 1],
    ['  42  ', 42],
    [2_147_483_647, 2_147_483_647],
    ['2147483647', 2_147_483_647],
  ])('parses valid positive INT4 value %j as %i', (input, expected) => {
    expect(parsePositiveIntId(input)).toBe(expected);
  });

  it.each([
    0,
    '0',
    -1,
    '-1',
    '12abc',
    '01',
    '1.5',
    1.5,
    2_147_483_648,
    '2147483648',
    '9999999999999',
    '',
    '   ',
    NaN,
    Infinity,
    -Infinity,
    null,
    undefined,
    {},
    [],
  ])('rejects invalid value %j', (input) => {
    expect(parsePositiveIntId(input)).toBeNull();
  });

  it('is shared by post-drafts and user-niches helpers', () => {
    expect(draftParsePositiveIntId).toBe(parsePositiveIntId);
    for (const sample of [1, '42', ' 7 ', 0, '-1', '12abc', '9999999999999', 2_147_483_647, 2_147_483_648]) {
      expect(parsePositiveNicheId(sample)).toBe(parsePositiveIntId(sample));
    }
  });
});
