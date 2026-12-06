/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { channel as baseChannel } from '@/lib/__tests__/fixtures/channel-metrics';
import type { UserNicheSummary } from '@/lib/types';

const mocks = vi.hoisted(() => ({
  useNiche: vi.fn(),
  switchNiche: vi.fn(),
  refreshNiches: vi.fn(),
}));

vi.mock('../NicheContext', () => ({
  useNiche: mocks.useNiche,
}));

import { TransferChannelsModal } from '../TransferChannelsModal';
import { ChannelsTable } from '../../ChannelsTable';
import { ChannelHeader } from '../../channel/ChannelHeader';

const nicheMain: UserNicheSummary = {
  id: 1,
  name: 'Основная ниша',
  description: null,
  color: 'cyan',
  defaultCpmCategory: 'general',
  sortOrder: 0,
  totalChannels: 4,
  activeChannels: 4,
  myChannel: null,
  totalSubscribers: 50000,
  avgErr7d: 12.4,
  posts24h: 8,
  fraudSignals24h: 0,
  activeDraftsCount: 0,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-04T10:00:00Z',
};

const nicheCoffee: UserNicheSummary = {
  id: 2,
  name: 'Кофе / Кофейни',
  description: 'Кофейные проекты',
  color: 'amber',
  defaultCpmCategory: 'business',
  sortOrder: 1,
  totalChannels: 2,
  activeChannels: 2,
  myChannel: null,
  totalSubscribers: 18000,
  avgErr7d: 15.1,
  posts24h: 4,
  fraudSignals24h: 0,
  activeDraftsCount: 1,
  createdAt: '2026-12-02T10:00:00Z',
  updatedAt: '2026-12-04T10:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.switchNiche.mockResolvedValue(true);
  mocks.refreshNiches.mockResolvedValue(undefined);
  mocks.useNiche.mockReturnValue({
    niches: [nicheMain, nicheCoffee],
    activeNicheId: 1,
    activeNiche: nicheMain,
    isMasterMode: false,
    loading: false,
    refreshNiches: mocks.refreshNiches,
    switchNiche: mocks.switchNiche,
    exitToHub: vi.fn(),
    openCreateModal: vi.fn(),
    openEditModal: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('TransferChannelsModal & niche transfer UI', () => {
  it('moves channels into an existing target niche and switches into target niche on confirmation', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: {
          mode: 'move',
          sourceNicheId: 1,
          targetNicheId: 2,
          targetNicheName: 'Кофе / Кофейни',
          requestedCount: 2,
          movedCount: 2,
          copiedCount: 0,
          mergedIntoTargetCount: 0,
          alreadyInTargetCount: 0,
          demotedMineCount: 0,
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const onClose = vi.fn();
    const onCompleted = vi.fn();

    render(
      React.createElement(TransferChannelsModal, {
        isOpen: true,
        channels: [
          { id: 10, title: 'Coffee Guide' },
          { id: 11, title: 'Roasters Daily' },
        ],
        onClose,
        onCompleted,
      }),
    );

    expect(screen.getByText('Выбрано каналов: 2')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /Перенести каналы/ }));

    expect(
      await screen.findByText('Перенесено каналов в «Кофе / Кофейни»: 2'),
    ).toBeDefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/niches/transfer-channels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceNicheId: 1,
        targetNicheId: 2,
        channelIds: [10, 11],
        mode: 'move',
      }),
    });
    expect(mocks.refreshNiches).toHaveBeenCalledOnce();
    expect(onCompleted).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Перейти в «Кофе / Кофейни»' }));
    await waitFor(() => {
      expect(mocks.switchNiche).toHaveBeenCalledWith(2);
      expect(onClose).toHaveBeenCalledOnce();
    });
  });

  it('creates a new niche inline when user has only one niche and copies channels there', async () => {
    mocks.useNiche.mockReturnValue({
      niches: [nicheMain],
      activeNicheId: 1,
      activeNiche: nicheMain,
      isMasterMode: false,
      loading: false,
      refreshNiches: mocks.refreshNiches,
      switchNiche: mocks.switchNiche,
      exitToHub: vi.fn(),
      openCreateModal: vi.fn(),
      openEditModal: vi.fn(),
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/niches') {
        return {
          ok: true,
          json: async () => ({
            niche: { ...nicheCoffee, id: 9, name: 'Бариста' },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          result: {
            mode: 'copy',
            sourceNicheId: 1,
            targetNicheId: 9,
            targetNicheName: 'Бариста',
            requestedCount: 1,
            movedCount: 0,
            copiedCount: 1,
            mergedIntoTargetCount: 0,
            alreadyInTargetCount: 0,
            demotedMineCount: 0,
          },
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      React.createElement(TransferChannelsModal, {
        isOpen: true,
        channels: [{ id: 10, title: 'Coffee Guide' }],
        onClose: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /Скопировать/ }));
    fireEvent.change(screen.getByLabelText('Название новой ниши'), {
      target: { value: '  Бариста  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать каналы' }));

    expect(await screen.findByText('Обработано для «Бариста»: 1')).toBeDefined();
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/niches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Бариста',
        color: 'cyan',
        defaultCpmCategory: 'general',
      }),
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/niches/transfer-channels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceNicheId: 1,
        targetNicheId: 9,
        channelIds: [10],
        mode: 'copy',
      }),
    });
  });

  it('supports bulk selecting filtered folder channels in ChannelsTable and transferring them', async () => {
    const chCoffee = { ...baseChannel, id: 10, title: 'Coffee Lab', tags: ['кофе'], sparkline7d: [] };
    const chOther = { ...baseChannel, id: 20, title: 'General News', tags: ['новости'], sparkline7d: [] };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: {
          mode: 'move',
          sourceNicheId: 1,
          targetNicheId: 2,
          targetNicheName: 'Кофе / Кофейни',
          requestedCount: 1,
          movedCount: 1,
          copiedCount: 0,
          mergedIntoTargetCount: 0,
          alreadyInTargetCount: 0,
          demotedMineCount: 0,
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const onChannelsChanged = vi.fn();

    render(
      React.createElement(ChannelsTable, {
        channels: [chCoffee, chOther],
        onChannelsChanged,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Распределить по нишам' }));
    fireEvent.click(screen.getByRole('button', { name: /^кофе\s*1$/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать показанные (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Перенести / скопировать (1)' }));

    expect(await screen.findByText('Канал: «Coffee Lab»')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Перенести каналы' }));

    await waitFor(() => {
      expect(onChannelsChanged).toHaveBeenCalledOnce();
    });
  });

  it('opens single-channel transfer modal from ChannelHeader and triggers onMovedAway when staying in source', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/ad-price')) {
        return { ok: true, json: async () => ({ estimatedPricePerPost: 500, cpm: 200, confidence: 'high' }) };
      }
      return {
        ok: true,
        json: async () => ({
          result: {
            mode: 'move',
            sourceNicheId: 1,
            targetNicheId: 2,
            targetNicheName: 'Кофе / Кофейни',
            requestedCount: 1,
            movedCount: 1,
            copiedCount: 0,
            mergedIntoTargetCount: 0,
            alreadyInTargetCount: 0,
            demotedMineCount: 0,
          },
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    const onMovedAway = vi.fn();

    render(
      React.createElement(ChannelHeader, {
        channel: { ...baseChannel, id: 15, title: 'Espresso Weekly' },
        period: '7d',
        onPeriodChange: vi.fn(),
        onMineChanged: vi.fn(),
        onMovedAway,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'В другую нишу' }));
    expect(await screen.findByText('Канал: «Espresso Weekly»')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Перенести каналы' }));
    expect(await screen.findByText('Перенесено каналов в «Кофе / Кофейни»: 1')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Остаться здесь' }));
    expect(onMovedAway).toHaveBeenCalledOnce();
  });
});
