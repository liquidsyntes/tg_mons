/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/posts',
}));

vi.mock('../PostAnalysisModal', () => ({
  PostAnalysisModal: () => null,
}));


import {
  MAX_SELECTED_POSTS,
  PostSelectionProvider,
  usePostSelection,
} from '../PostSelectionContext';
import type { PostSelectionItem } from '@/lib/types';

function makeItem(id: number): PostSelectionItem {
  return {
    id,
    channelId: 100 + id,
    channelTitle: `Канал ${id}`,
    publishedAt: '2026-11-20T10:00:00.000Z',
    excerpt: `Фрагмент поста #${id}`,
    views: 1000 * id,
    err: 4.5,
  };
}

function Harness() {
  const { selectedPosts, togglePost, isSelected, studioSession } = usePostSelection();
  return (
    <div>
      <span data-testid="refs">{studioSession?.referencePostIds?.join()}</span>
      <span data-testid="count">{selectedPosts.length}</span>
      {[1, 2, 3, 4, 5, 6].map((id) => (
        <button key={id} type="button" onClick={() => togglePost(makeItem(id))}>
          {`toggle-${id}:${isSelected(id) ? 'on' : 'off'}`}
        </button>
      ))}
    </div>
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe('PostSelectionContext and PostSelectionTray', () => {
  it('enforces max 5 selected posts, persists to sessionStorage, and allows clearing', () => {
    render(
      <PostSelectionProvider>
        <Harness />
      </PostSelectionProvider>,
    );

    for (let id = 1; id <= MAX_SELECTED_POSTS; id++) {
      fireEvent.click(screen.getByRole('button', { name: `toggle-${id}:off` }));
    }

    expect(screen.getByTestId('count').textContent).toBe('5');
    expect(screen.getByRole('complementary', { name: 'Подборка публикаций для разбора' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'В студию (5)' }));
    expect(push).toHaveBeenCalledWith('/studio');
    expect(screen.getByTestId('refs').textContent).toBe('1,2,3,4,5');
    expect(screen.getByRole('button', { name: 'Разобрать (5)' })).toBeDefined();

    // Attempting 6th selection shows limit notice and keeps count at 5.
    fireEvent.click(screen.getByRole('button', { name: 'toggle-6:off' }));
    expect(screen.getByTestId('count').textContent).toBe('5');
    expect(screen.getByRole('status').textContent).toContain('максимум 5');

    const stored = window.sessionStorage.getItem('tgmon:post-selection:v1');
    expect(stored).not.toBeNull();
    expect(JSON.parse(stored ?? '[]')).toHaveLength(5);

    fireEvent.click(screen.getByRole('button', { name: 'Очистить' }));
    expect(screen.getByTestId('count').textContent).toBe('0');
    expect(window.sessionStorage.getItem('tgmon:post-selection:v1')).toBeNull();
  });

  it('hydrates stored selection from sessionStorage on mount', () => {
    window.sessionStorage.setItem(
      'tgmon:post-selection:v1',
      JSON.stringify([makeItem(11), makeItem(12)]),
    );

    render(
      <PostSelectionProvider>
        <Harness />
      </PostSelectionProvider>,
    );

    expect(screen.getByTestId('count').textContent).toBe('2');
    expect(screen.getByRole('button', { name: 'Разобрать (2)' })).toBeDefined();
  });
});
