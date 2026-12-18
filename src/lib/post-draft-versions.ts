import { isDeepStrictEqual } from 'node:util';
import type { PostDraft, PostDraftVersionReason, Prisma } from '@prisma/client';
import { isValidTargetFormat, readDraftBrief } from './post-drafts';
import type { DraftContent, DraftSaveReason } from './types';

export const VERSION_LIMIT = 50;

export function isDraftSaveReason(value: unknown): value is DraftSaveReason {
  return value === 'manual' || value === 'autosave' || value === 'ai_generation' || value === 'ai_edit';
}

type StoredContent = Pick<PostDraft, 'title' | 'draftText' | 'brief' | 'targetFormat'>;

export function draftContent(row: StoredContent): DraftContent {
  if (!isValidTargetFormat(row.targetFormat)) throw new Error('Повреждён формат черновика');
  return {
    title: row.title, draftText: row.draftText, brief: readDraftBrief(row.brief),
    targetFormat: row.targetFormat,
  };
}

export function initialVersion(content: DraftContent, reason: DraftSaveReason) {
  if (reason === 'autosave' || (!content.title && !content.draftText && !Object.keys(content.brief).length)) {
    return undefined;
  }
  return { create: { ...content, number: 1, reason: reason === 'manual' ? 'initial' as const : reason } };
}

// Вызывается только под блокировкой родительской строки. Номер не зависит от revision.
export async function recordDraftVersions(
  tx: Prisma.TransactionClient,
  draftId: number,
  before: DraftContent,
  after: DraftContent,
  reason: PostDraftVersionReason | 'autosave',
  working?: DraftContent,
): Promise<void> {
  const last = await tx.postDraftVersion.findFirst({ where: { draftId }, orderBy: { number: 'desc' } });
  const rows: Prisma.PostDraftVersionCreateManyInput[] = [];
  let previous = last && draftContent(last);
  let number = last?.number ?? 0;
  function append(content: DraftContent, cause: PostDraftVersionReason) {
    if (isDeepStrictEqual(previous, content)) return;
    rows.push({ draftId, ...content, number: ++number, reason: cause });
    previous = content;
  }

  if (reason === 'restore') {
    append(before, 'before_restore');
    if (working) append(working, 'before_restore');
  } else if (!isDeepStrictEqual(before, after) && (!last || reason === 'ai_generation' || reason === 'ai_edit')) {
    append(before, last ? 'manual' : 'initial');
  }
  if (reason !== 'autosave') append(after, reason);
  if (!rows.length) return;
  await tx.postDraftVersion.createMany({ data: rows });
  if (number > VERSION_LIMIT) {
    await tx.postDraftVersion.deleteMany({ where: { draftId, number: { lte: number - VERSION_LIMIT } } });
  }
}
