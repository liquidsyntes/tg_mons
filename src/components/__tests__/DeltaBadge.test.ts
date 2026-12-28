/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { describe, it, expect, afterEach } from 'vitest';
import { DeltaBadge } from '../DeltaBadge';

describe('DeltaBadge', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders positive delta with emerald classes and no falsy class artifacts', () => {
    const { container } = render(
      React.createElement(DeltaBadge, {
        abs: 120,
        percent: 4.5,
        size: 'lg',
        className: 'custom-delta',
      }),
    );

    const root = container.firstElementChild;
    expect(root).not.toBeNull();
    expect(root?.className).toContain('text-emerald-400');
    expect(root?.className).toContain('text-sm');
    expect(root?.className).toContain('custom-delta');
    expect(root?.className).not.toContain('false');
    expect(root?.className).not.toContain('undefined');
    expect(screen.getByText('+120')).toBeDefined();
    expect(screen.getByText('(+4.5%)')).toBeDefined();
  });

  it('renders negative delta with rose classes and coverage marker when partial', () => {
    const { container } = render(
      React.createElement(DeltaBadge, {
        abs: -15,
        percent: -1.2,
        coverageDays: 3,
        nominalDays: 7,
        size: 'sm',
      }),
    );

    const root = container.firstElementChild;
    expect(root?.className).toContain('text-rose-400');
    expect(root?.className).toContain('text-xs');
    expect(root?.className).not.toContain('false');
    expect(screen.getByText('-15')).toBeDefined();
    expect(screen.getByText('(3д)')).toBeDefined();
  });

  it('renders zero delta with neutral slate classes', () => {
    const { container } = render(
      React.createElement(DeltaBadge, {
        abs: 0,
        percent: 0,
        showAbs: false,
      }),
    );

    const root = container.firstElementChild;
    expect(root?.className).toContain('text-slate-400');
    expect(screen.getByText('0.0%')).toBeDefined();
  });

  it.each([null, Number.NaN])('renders н/д for missing or NaN abs (%s)', (abs) => {
    const { container } = render(
      React.createElement(DeltaBadge, {
        abs,
        percent: null,
        className: 'missing-delta',
      }),
    );

    const root = container.firstElementChild;
    expect(root?.className).toContain('text-slate-500');
    expect(root?.className).toContain('missing-delta');
    expect(root?.className).not.toContain('undefined');
    expect(screen.getByText('н/д')).toBeDefined();
  });
});
