/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const niche = vi.hoisted<{ activeNicheId: number | null }>(() => ({ activeNicheId: 7 }));
vi.mock('@/components/niches/NicheContext', () => ({ useNiche: () => niche }));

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
  niche.activeNicheId = 7;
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
    expect(JSON.parse(stored ?? 'null')).toMatchObject({ scope: 7, posts: [1, 2, 3, 4, 5].map(makeItem) });

    fireEvent.click(screen.getByRole('button', { name: 'Очистить' }));
    expect(screen.getByTestId('count').textContent).toBe('0');
    expect(window.sessionStorage.getItem('tgmon:post-selection:v1')).toBeNull();
  });

  it('waits for the matching active niche before showing saved excerpts', () => {
    niche.activeNicheId = null;
    window.sessionStorage.setItem(
      'tgmon:post-selection:v1',
      JSON.stringify({ scope: 7, posts: [makeItem(11), makeItem(12)] }),
    );

    const { rerender } = render(<PostSelectionProvider><Harness /></PostSelectionProvider>);
    expect(screen.getByTestId('count').textContent).toBe('0');
    niche.activeNicheId = 7;
    rerender(<PostSelectionProvider><Harness /></PostSelectionProvider>);
    expect(screen.getByTestId('count').textContent).toBe('2');
    expect(screen.getByRole('button', { name: 'Разобрать (2)' })).toBeDefined();
  });

  it.each([
    { source: 'legacy', value: [makeItem(1)] },
    { source: 'another niche', value: { scope: 8, posts: [makeItem(1)] } },
  ])('drops excerpts from $source storage on login', ({ value }) => {
    window.sessionStorage.setItem('tgmon:post-selection:v1', JSON.stringify(value));
    render(<PostSelectionProvider><Harness /></PostSelectionProvider>);
    expect(screen.getByTestId('count').textContent).toBe('0');
    expect(window.sessionStorage.getItem('tgmon:post-selection:v1')).toBeNull();
  });

  it('clears selection and pending Studio materials on cross-tab logout', () => {
    render(<PostSelectionProvider><Harness /></PostSelectionProvider>);
    fireEvent.click(screen.getByText('toggle-1:off'));
    fireEvent.click(screen.getByText('В студию (1)'));
    fireEvent(window, new StorageEvent('storage', { key: 'tgmon:studio:logout' }));
    expect(screen.getByTestId('refs').textContent).toBe('');
    expect(screen.getByTestId('count').textContent).toBe('0');
    expect(window.sessionStorage.getItem('tgmon:post-selection:v1')).toBeNull();
  });
});
