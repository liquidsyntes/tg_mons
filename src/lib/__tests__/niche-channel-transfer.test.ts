import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  nicheFindFirst: vi.fn(),
  subFindMany: vi.fn(),
  subFindFirst: vi.fn(),
  subCreate: vi.fn(),
  subUpdate: vi.fn(),
  subDelete: vi.fn(),
  alertRuleUpdateMany: vi.fn(),
  aiReportUpdateMany: vi.fn(),
  postDraftUpdateMany: vi.fn(),
  transaction: vi.fn(),
  metricsInvalidate: vi.fn(),
  bestTimeInvalidate: vi.fn(),
}));

vi.mock('../prisma', () => ({
  prisma: {
    userNiche: {
      findFirst: mocks.nicheFindFirst,
    },
    userChannel: {
      findMany: mocks.subFindMany,
      findFirst: mocks.subFindFirst,
      create: mocks.subCreate,
      update: mocks.subUpdate,
      delete: mocks.subDelete,
    },
    alertRule: { updateMany: mocks.alertRuleUpdateMany },
    aiReport: { updateMany: mocks.aiReportUpdateMany },
    postDraft: { updateMany: mocks.postDraftUpdateMany },
    $transaction: mocks.transaction,
  },
}));

vi.mock('../cache', () => ({
  metricsCache: { invalidate: mocks.metricsInvalidate },
  bestTimeCache: { invalidate: mocks.bestTimeInvalidate },
}));

import {
  NicheChannelTransferError,
  parseTransferChannelIds,
  transferChannelsBetweenNiches,
} from '../niche-channel-transfer';

describe('niche-channel-transfer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.nicheFindFirst.mockImplementation(async ({ where }: { where: { id: number } }) => {
      if (where.id === 1) return { id: 1, name: 'Основная ниша', defaultCpmCategory: 'general' };
      if (where.id === 2) return { id: 2, name: 'Кофейни', defaultCpmCategory: 'business' };
      return null;
    });
    mocks.subFindFirst.mockResolvedValue(null);
    mocks.subCreate.mockResolvedValue({ id: 100 });
    mocks.subUpdate.mockResolvedValue({ id: 100 });
    mocks.subDelete.mockResolvedValue({ id: 100 });
    mocks.alertRuleUpdateMany.mockResolvedValue({ count: 0 });
    mocks.aiReportUpdateMany.mockResolvedValue({ count: 0 });
    mocks.postDraftUpdateMany.mockResolvedValue({ count: 0 });
    mocks.transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        userChannel: {
          findFirst: mocks.subFindFirst,
          findMany: mocks.subFindMany,
          create: mocks.subCreate,
          update: mocks.subUpdate,
          delete: mocks.subDelete,
        },
        alertRule: { updateMany: mocks.alertRuleUpdateMany },
        aiReport: { updateMany: mocks.aiReportUpdateMany },
        postDraft: { updateMany: mocks.postDraftUpdateMany },
      }),
    );
  });

  it('parses, deduplicates and validates channelIds', () => {
    expect(parseTransferChannelIds([5, '7', 5])).toEqual([5, 7]);
    expect(parseTransferChannelIds([])).toBeNull();
    expect(parseTransferChannelIds([0])).toBeNull();
    expect(parseTransferChannelIds(['abc'])).toBeNull();
  });

  it('rejects identical source and target niches or missing channels', async () => {
    await expect(
      transferChannelsBetweenNiches({
        userId: 7,
        sourceNicheId: 1,
        targetNicheId: 1,
        channelIds: [10],
        mode: 'move',
      }),
    ).rejects.toMatchObject({ status: 400 } satisfies Partial<NicheChannelTransferError>);

    mocks.subFindMany.mockResolvedValueOnce([]);
    await expect(
      transferChannelsBetweenNiches({
        userId: 7,
        sourceNicheId: 1,
        targetNicheId: 2,
        channelIds: [10],
        mode: 'move',
      }),
    ).rejects.toMatchObject({ status: 404 } satisfies Partial<NicheChannelTransferError>);
  });

  it('copies channels preserving tags and custom rates while demoting isMine in target copy', async () => {
    mocks.subFindMany
      .mockResolvedValueOnce([
        {
          id: 11,
          userId: 7,
          nicheId: 1,
          channelId: 10,
          isMine: true,
          isFavorite: true,
          isActive: true,
          niche: 'general',
          tags: ['Кофе', 'Киев'],
          customAdPriceUah: 2500,
          customCpmUah: 350,
        },
        {
          id: 12,
          userId: 7,
          nicheId: 1,
          channelId: 20,
          isMine: false,
          isFavorite: false,
          isActive: true,
          niche: 'tech',
          tags: ['Обзор'],
          customAdPriceUah: null,
          customCpmUah: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 55,
          userId: 7,
          nicheId: 2,
          channelId: 20,
          isMine: false,
          isFavorite: false,
          isActive: false,
          niche: 'business',
          tags: ['Бариста', 'обзор'],
          customAdPriceUah: null,
          customCpmUah: 400,
        },
      ]);

    const result = await transferChannelsBetweenNiches({
      userId: 7,
      sourceNicheId: 1,
      targetNicheId: 2,
      channelIds: [10, 20],
      mode: 'copy',
    });

    expect(result).toEqual({
      mode: 'copy',
      sourceNicheId: 1,
      targetNicheId: 2,
      targetNicheName: 'Кофейни',
      requestedCount: 2,
      movedCount: 0,
      copiedCount: 1,
      mergedIntoTargetCount: 0,
      alreadyInTargetCount: 1,
      demotedMineCount: 1,
    });

    expect(mocks.subCreate).toHaveBeenCalledWith({
      data: {
        userId: 7,
        nicheId: 2,
        channelId: 10,
        isMine: false,
        isFavorite: true,
        isActive: true,
        niche: 'business',
        tags: ['Кофе', 'Киев'],
        customAdPriceUah: 2500,
        customCpmUah: 350,
      },
    });
    expect(mocks.subUpdate).toHaveBeenCalledWith({
      where: { id: 55 },
      data: {
        isActive: true,
        isFavorite: false,
        tags: ['Бариста', 'обзор'],
        customAdPriceUah: null,
        customCpmUah: 400,
      },
    });
    expect(mocks.metricsInvalidate).toHaveBeenCalledOnce();
    expect(mocks.bestTimeInvalidate).toHaveBeenCalledOnce();
  });

  it('moves channels, merges duplicates, guards single isMine per niche and updates related rules/reports', async () => {
    mocks.subFindMany
      .mockResolvedValueOnce([
        {
          id: 11,
          userId: 7,
          nicheId: 1,
          channelId: 10,
          isMine: true,
          isFavorite: false,
          isActive: true,
          niche: 'general',
          tags: ['Авторский'],
          customAdPriceUah: 1500,
          customCpmUah: null,
        },
        {
          id: 12,
          userId: 7,
          nicheId: 1,
          channelId: 20,
          isMine: false,
          isFavorite: true,
          isActive: true,
          niche: 'crypto',
          tags: ['Анонсы'],
          customAdPriceUah: 3000,
          customCpmUah: 500,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 90,
          userId: 7,
          nicheId: 2,
          channelId: 20,
          isMine: false,
          isFavorite: false,
          isActive: true,
          niche: 'general',
          tags: ['Кофе'],
          customAdPriceUah: null,
          customCpmUah: 450,
        },
      ]);
    mocks.subFindFirst.mockResolvedValueOnce({ id: 88, channelId: 99 });

    const result = await transferChannelsBetweenNiches({
      userId: 7,
      sourceNicheId: 1,
      targetNicheId: 2,
      channelIds: [10, 20],
      mode: 'move',
    });

    expect(result).toEqual({
      mode: 'move',
      sourceNicheId: 1,
      targetNicheId: 2,
      targetNicheName: 'Кофейни',
      requestedCount: 2,
      movedCount: 2,
      copiedCount: 0,
      mergedIntoTargetCount: 1,
      alreadyInTargetCount: 0,
      demotedMineCount: 1,
    });

    expect(mocks.subUpdate).toHaveBeenCalledWith({
      where: { id: 11 },
      data: {
        nicheId: 2,
        isMine: false,
        niche: 'business',
      },
    });
    expect(mocks.subDelete).toHaveBeenCalledWith({ where: { id: 12 } });
    expect(mocks.subUpdate).toHaveBeenCalledWith({
      where: { id: 90 },
      data: {
        isMine: false,
        isActive: true,
        isFavorite: true,
        niche: 'crypto',
        tags: ['Кофе', 'Анонсы'],
        customAdPriceUah: 3000,
        customCpmUah: 450,
      },
    });
    expect(mocks.alertRuleUpdateMany).toHaveBeenCalledWith({
      where: { userId: 7, nicheId: 1, channelId: { in: [10, 20] } },
      data: { nicheId: 2 },
    });
    expect(mocks.aiReportUpdateMany).toHaveBeenCalledWith({
      where: { userId: 7, nicheId: 1, channelId: { in: [10, 20] }, type: { not: 'trend' } },
      data: { nicheId: 2 },
    });
    expect(mocks.postDraftUpdateMany).toHaveBeenCalledWith({
      where: { userId: 7, nicheId: 1, targetChannelId: { in: [10, 20] } },
      data: { targetChannelId: null, revision: { increment: 1 } },
    });
  });
});
