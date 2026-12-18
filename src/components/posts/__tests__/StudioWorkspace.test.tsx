/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { StudioWorkspace } from '../StudioWorkspace';

let activeNicheId = 1;
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/components/niches/NicheContext', () => ({ useNiche: () => ({ activeNicheId }) }));
vi.mock('../PostSelectionContext', () => ({
  usePostSelection: () => ({
    selectedPosts: [], closeStudio: vi.fn(), boardState: [{ 4: { text: 'Локальный ввод', revision: 1 } }],
  }),
}));
vi.mock('@/components/help/HelpPopover', () => ({ HelpPopover: () => null }));

afterEach(() => {
  cleanup();
  activeNicheId = 1;
  vi.unstubAllGlobals();
});

function draft(id: number) {
  return Response.json({ draft: { id, userId: 1, nicheId: activeNicheId, revision: 2, draftText: 'Текст ' + id, references: [], brief: {} } });
}

describe('StudioWorkspace', () => {
  it('never renders board input before the scoped GET succeeds', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetcher);
    render(<StudioWorkspace id="4" />);
    await screen.findByRole('alert');
    expect(screen.queryByDisplayValue('Локальный ввод')).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('ignores late results after a draft or niche switch, including local board input', async () => {
    const pending: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string) => url === '/api/posts/drafts'
      ? Promise.resolve(Response.json({ drafts: [] }))
      : new Promise<Response>(resolve => pending.push(resolve))));
    const { rerender } = render(<StudioWorkspace id="4" />);
    rerender(<StudioWorkspace id="5" />);
    activeNicheId = 2;
    rerender(<StudioWorkspace id="5" />);
    await act(async () => pending[2](draft(5)));
    await act(async () => { pending[0](draft(4)); pending[1](draft(6)); });
    expect(screen.getByDisplayValue('Текст 5')).toBeDefined();
    expect(screen.queryByDisplayValue('Локальный ввод')).toBeNull();
  });
});
