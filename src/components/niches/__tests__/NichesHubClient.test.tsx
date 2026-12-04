/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UserNicheSummary } from '@/lib/types';

const mocks = vi.hoisted(() => ({
  useNiche: vi.fn(),
  switchNiche: vi.fn(),
  refreshNiches: vi.fn(),
  openCreateModal: vi.fn(),
  openEditModal: vi.fn(),
}));

vi.mock('../NicheContext', () => ({
  useNiche: mocks.useNiche,
}));

import { NichesHubClient } from '../NichesHubClient';

const sampleNiches: UserNicheSummary[] = [
  {
    id: 1,
    name: 'Кофе / Кофейни',
    description: 'Спешелти обжарщики и кофейни',
    color: 'amber',
    defaultCpmCategory: 'business',
    sortOrder: 0,
    totalChannels: 8,
    activeChannels: 7,
    myChannel: {
      id: 10,
      title: 'Coffee Hub',
      username: 'coffee_hub',
      currentMembers: 12400,
      delta7dPercent: 3.4,
    },
    totalSubscribers: 95000,
    avgErr7d: 18.5,
    posts24h: 14,
    fraudSignals24h: 0,
    activeDraftsCount: 2,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-04T06:00:00Z',
  },
  {
    id: 2,
    name: 'БДСМ',
    description: null,
    color: 'violet',
    defaultCpmCategory: 'entertainment',
    sortOrder: 1,
    totalChannels: 5,
    activeChannels: 5,
    myChannel: null,
    totalSubscribers: 41000,
    avgErr7d: null,
    posts24h: 6,
    fraudSignals24h: 1,
    activeDraftsCount: 0,
    createdAt: '2026-12-02T10:00:00Z',
    updatedAt: '2026-12-04T06:00:00Z',
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ version: '8b60243' }),
    }),
  );
  mocks.switchNiche.mockResolvedValue(true);
  mocks.refreshNiches.mockResolvedValue(undefined);
  mocks.useNiche.mockReturnValue({
    niches: sampleNiches,
    activeNicheId: null,
    activeNiche: null,
    isMasterMode: false,
    loading: false,
    refreshNiches: mocks.refreshNiches,
    switchNiche: mocks.switchNiche,
    exitToHub: vi.fn(),
    openCreateModal: mocks.openCreateModal,
    openEditModal: mocks.openEditModal,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('NichesHubClient', () => {
  it('renders onboarding CTA when user has no niches yet', async () => {
    mocks.useNiche.mockReturnValue({
      niches: [],
      activeNicheId: null,
      activeNiche: null,
      isMasterMode: false,
      loading: false,
      refreshNiches: mocks.refreshNiches,
      switchNiche: mocks.switchNiche,
      exitToHub: vi.fn(),
      openCreateModal: mocks.openCreateModal,
      openEditModal: mocks.openEditModal,
    });

    render(React.createElement(NichesHubClient));
    expect(await screen.findByText('Создайте вашу первую нишу')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Создать первую нишу' }));
    expect(mocks.openCreateModal).toHaveBeenCalledTimes(1);
  });

  it('renders niche cards with KPIs and enters selected niche on click', async () => {
    render(React.createElement(NichesHubClient));
    expect(await screen.findByText('Кофе / Кофейни')).toBeDefined();
    expect(screen.getByText('БДСМ')).toBeDefined();
    expect(screen.getByText('Coffee Hub')).toBeDefined();
    expect(screen.getByText('«Мой канал» в этой нише не назначен')).toBeDefined();
    expect(screen.getByText('Сигналов 24ч: 1')).toBeDefined();
    expect(screen.getByText('Черновиков: 2')).toBeDefined();

    const openButtons = screen.getAllByRole('button', { name: /Открыть нишу/ });
    expect(openButtons).toHaveLength(2);
    fireEvent.click(openButtons[0]);
    expect(mocks.switchNiche).toHaveBeenCalledWith(1, { navigateToRoot: true });
  });
});
