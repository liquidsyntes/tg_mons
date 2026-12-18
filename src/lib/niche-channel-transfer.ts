import { prisma } from './prisma';
import { bestTimeCache, metricsCache } from './cache';
import { parsePositiveNicheId } from './user-niches';
import type { NicheChannelTransferMode, NicheChannelTransferResult } from './types';

export const MAX_TRANSFER_CHANNELS = 200;
const MAX_MERGED_TAGS = 10;

export class NicheChannelTransferError extends Error {
  readonly status: 400 | 403 | 404;

  constructor(status: 400 | 403 | 404, message: string) {
    super(message);
    this.name = 'NicheChannelTransferError';
    this.status = status;
  }
}

export function isValidTransferMode(raw: unknown): raw is NicheChannelTransferMode {
  return raw === 'move' || raw === 'copy';
}

export function parseTransferChannelIds(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_TRANSFER_CHANNELS) {
    return null;
  }
  const unique: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    const parsed = parsePositiveNicheId(item);
    if (parsed === null) {
      return null;
    }
    if (!seen.has(parsed)) {
      seen.add(parsed);
      unique.push(parsed);
    }
  }
  return unique.length > 0 ? unique : null;
}

function mergeSubscriptionTags(existingTags: readonly string[], incomingTags: readonly string[]): string[] {
  const result: string[] = [];
  const seenLower = new Set<string>();
  for (const raw of [...existingTags, ...incomingTags]) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seenLower.has(key)) continue;
    seenLower.add(key);
    result.push(trimmed);
    if (result.length >= MAX_MERGED_TAGS) break;
  }
  return result;
}

export interface TransferChannelsBetweenNichesInput {
  userId: number;
  sourceNicheId: number;
  targetNicheId: number;
  channelIds: readonly number[];
  mode: NicheChannelTransferMode;
}

export async function transferChannelsBetweenNiches(
  input: TransferChannelsBetweenNichesInput,
): Promise<NicheChannelTransferResult> {
  const { userId, sourceNicheId, targetNicheId, mode } = input;
  const uniqueChannelIds = parseTransferChannelIds([...input.channelIds]);
  if (!uniqueChannelIds) {
    throw new NicheChannelTransferError(400, 'Выберите от 1 до 200 каналов для переноса');
  }
  if (!isValidTransferMode(mode)) {
    throw new NicheChannelTransferError(400, 'Некорректный режим переноса (move | copy)');
  }
  if (sourceNicheId === targetNicheId) {
    throw new NicheChannelTransferError(400, 'Исходная и целевая ниши должны различаться');
  }

  const [sourceNiche, targetNiche] = await Promise.all([
    prisma.userNiche.findFirst({
      where: { id: sourceNicheId, userId, isArchived: false },
      select: { id: true, name: true, defaultCpmCategory: true },
    }),
    prisma.userNiche.findFirst({
      where: { id: targetNicheId, userId, isArchived: false },
      select: { id: true, name: true, defaultCpmCategory: true },
    }),
  ]);

  if (!sourceNiche) {
    throw new NicheChannelTransferError(404, 'Исходная ниша не найдена');
  }
  if (!targetNiche) {
    throw new NicheChannelTransferError(404, 'Целевая ниша не найдена');
  }

  const sourceSubs = await prisma.userChannel.findMany({
    where: {
      userId,
      nicheId: sourceNicheId,
      channelId: { in: uniqueChannelIds },
    },
    orderBy: { id: 'asc' },
  });

  if (sourceSubs.length !== uniqueChannelIds.length) {
    throw new NicheChannelTransferError(
      404,
      'Один или несколько выбранных каналов не найдены в исходной нише',
    );
  }

  let movedCount = 0;
  let copiedCount = 0;
  let mergedIntoTargetCount = 0;
  let alreadyInTargetCount = 0;
  let demotedMineCount = 0;

  await prisma.$transaction(async (tx) => {
    const [existingMineInTarget, existingTargetSubs] = await Promise.all([
      tx.userChannel.findFirst({
        where: { nicheId: targetNicheId, isMine: true },
        select: { id: true, channelId: true },
      }),
      tx.userChannel.findMany({
        where: {
          nicheId: targetNicheId,
          channelId: { in: uniqueChannelIds },
        },
      }),
    ]);

    const targetSubsByChannelId = new Map(existingTargetSubs.map((sub) => [sub.channelId, sub]));

    if (mode === 'copy') {
      for (const sourceSub of sourceSubs) {
        const existingTarget = targetSubsByChannelId.get(sourceSub.channelId);
        if (!existingTarget) {
          if (sourceSub.isMine) {
            demotedMineCount += 1;
          }
          const resolvedCpmCategory =
            sourceSub.niche && sourceSub.niche !== 'general'
              ? sourceSub.niche
              : targetNiche.defaultCpmCategory || sourceSub.niche || 'general';
          await tx.userChannel.create({
            data: {
              userId,
              nicheId: targetNicheId,
              channelId: sourceSub.channelId,
              isMine: false,
              isFavorite: sourceSub.isFavorite,
              isActive: sourceSub.isActive,
              niche: resolvedCpmCategory,
              tags: sourceSub.tags ?? [],
              customAdPriceUah: sourceSub.customAdPriceUah,
              customCpmUah: sourceSub.customCpmUah,
            },
          });
          copiedCount += 1;
        } else {
          const mergedTags = mergeSubscriptionTags(existingTarget.tags ?? [], sourceSub.tags ?? []);
          await tx.userChannel.update({
            where: { id: existingTarget.id },
            data: {
              isActive: existingTarget.isActive || sourceSub.isActive,
              isFavorite: existingTarget.isFavorite || sourceSub.isFavorite,
              tags: mergedTags,
              customAdPriceUah: existingTarget.customAdPriceUah ?? sourceSub.customAdPriceUah,
              customCpmUah: existingTarget.customCpmUah ?? sourceSub.customCpmUah,
            },
          });
          alreadyInTargetCount += 1;
        }
      }
      return;
    }

    let targetHasMine = existingMineInTarget !== null;

    for (const sourceSub of sourceSubs) {
      const existingTarget = targetSubsByChannelId.get(sourceSub.channelId);
      if (!existingTarget) {
        const nextIsMine = sourceSub.isMine && !targetHasMine;
        if (nextIsMine) {
          targetHasMine = true;
        } else if (sourceSub.isMine) {
          demotedMineCount += 1;
        }
        const resolvedCpmCategory =
          sourceSub.niche && sourceSub.niche !== 'general'
            ? sourceSub.niche
            : targetNiche.defaultCpmCategory || sourceSub.niche || 'general';

        await tx.userChannel.update({
          where: { id: sourceSub.id },
          data: {
            nicheId: targetNicheId,
            isMine: nextIsMine,
            niche: resolvedCpmCategory,
          },
        });
        movedCount += 1;
      } else {
        const nextIsMine = existingTarget.isMine || (sourceSub.isMine && !targetHasMine);
        if (!existingTarget.isMine && nextIsMine) {
          targetHasMine = true;
        } else if (sourceSub.isMine && !existingTarget.isMine) {
          demotedMineCount += 1;
        }
        const mergedTags = mergeSubscriptionTags(existingTarget.tags ?? [], sourceSub.tags ?? []);
        const resolvedCpmCategory =
          existingTarget.niche && existingTarget.niche !== 'general'
            ? existingTarget.niche
            : sourceSub.niche && sourceSub.niche !== 'general'
              ? sourceSub.niche
              : targetNiche.defaultCpmCategory || existingTarget.niche || 'general';

        await tx.userChannel.delete({
          where: { id: sourceSub.id },
        });
        await tx.userChannel.update({
          where: { id: existingTarget.id },
          data: {
            isMine: nextIsMine,
            isActive: existingTarget.isActive || sourceSub.isActive,
            isFavorite: existingTarget.isFavorite || sourceSub.isFavorite,
            niche: resolvedCpmCategory,
            tags: mergedTags,
            customAdPriceUah: existingTarget.customAdPriceUah ?? sourceSub.customAdPriceUah,
            customCpmUah: existingTarget.customCpmUah ?? sourceSub.customCpmUah,
          },
        });
        movedCount += 1;
        mergedIntoTargetCount += 1;
      }
    }

    if (typeof tx.alertRule?.updateMany === 'function') {
      await tx.alertRule.updateMany({
        where: {
          userId,
          nicheId: sourceNicheId,
          channelId: { in: uniqueChannelIds },
        },
        data: { nicheId: targetNicheId },
      });
    }

    if (typeof tx.aiReport?.updateMany === 'function') {
      await tx.aiReport.updateMany({
        where: {
          userId,
          nicheId: sourceNicheId,
          channelId: { in: uniqueChannelIds },
          type: { not: 'trend' },
        },
        data: { nicheId: targetNicheId },
      });
    }

    if (typeof tx.postDraft?.updateMany === 'function') {
      await tx.postDraft.updateMany({
        where: {
          userId,
          nicheId: sourceNicheId,
          targetChannelId: { in: uniqueChannelIds },
        },
        data: { targetChannelId: null, revision: { increment: 1 } },
      });
    }
  });

  metricsCache.invalidate();
  bestTimeCache.invalidate();

  return {
    mode,
    sourceNicheId,
    targetNicheId,
    targetNicheName: targetNiche.name,
    requestedCount: uniqueChannelIds.length,
    movedCount,
    copiedCount,
    mergedIntoTargetCount,
    alreadyInTargetCount,
    demotedMineCount,
  };
}
