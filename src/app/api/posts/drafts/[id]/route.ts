import type { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { draftContent, isDraftSaveReason, recordDraftVersions } from '@/lib/post-draft-versions';
import { draftContext, draftNotFound, lockDraft, parseContentPatch } from './shared';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { metricsCache } from '@/lib/cache';
import { isValidContentPlanStatus } from '@/lib/metrics/content-plan';
import { loadDraftPublicationResults } from '@/lib/publication-results';
import { resolveRequestNiche } from '@/lib/user-niches';
import {
  MAX_DRAFT_NOTE_LENGTH,
  postDraftInclude,
  normalizeDraftVariantsInput,
  parsePlannedForDate,
  parsePositiveIntId,
  parseReferencePostIds,
  preservePeerCheckpointsForPublication,
  serializePostDraft,
  verifyReferencePostsAccess,
} from '@/lib/post-drafts';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const context = await draftContext(request, params);
  if (context instanceof NextResponse) return context;
  const { userId, draftId } = context;

  try {
    const { nicheId } = await resolveRequestNiche(request, userId);
    if (nicheId === null) return draftNotFound();
    const draft = await prisma.postDraft.findFirst({
      where: { id: draftId, userId, nicheId },
      include: postDraftInclude(userId, nicheId),
    });
    if (!draft) return draftNotFound();
    const results = await loadDraftPublicationResults(userId, [draft], nicheId);
    return NextResponse.json({ draft: serializePostDraft(draft, results.get(draft.id)) });
  } catch (error) {
    logger.error('GET /api/posts/drafts/[id] error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось загрузить черновик' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const context = await draftContext(request, params);
  if (context instanceof NextResponse) return context;
  const { userId, draftId } = context;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Некорректное тело запроса' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 });
  }

  const { expectedRevision, versionReason = 'manual' } = body;
  if (!isDraftSaveReason(versionReason)) {
    return NextResponse.json({ error: 'Некорректная причина сохранения' }, { status: 400 });
  }
  if (
    expectedRevision !== undefined &&
    (typeof expectedRevision !== 'number' || parsePositiveIntId(expectedRevision) === null)
  ) {
    return NextResponse.json({ error: 'Некорректная редакция черновика' }, { status: 400 });
  }

  const updateData: Prisma.PostDraftUpdateInput = { revision: { increment: 1 } };

  if (body.status !== undefined) {
    if (!isValidContentPlanStatus(body.status)) {
      return NextResponse.json({ error: 'Некорректный статус контент-плана' }, { status: 400 });
    }
    updateData.status = body.status;
  }

  if (body.plannedFor !== undefined) {
    const parsedDate = parsePlannedForDate(body.plannedFor);
    if (!parsedDate.valid) {
      return NextResponse.json({ error: 'Некорректная плановая дата публикации' }, { status: 400 });
    }
    updateData.plannedFor = parsedDate.value;
  }

  if (body.note !== undefined) {
    if (body.note !== null && typeof body.note !== 'string') {
      return NextResponse.json({ error: 'Некорректный формат заметки' }, { status: 400 });
    }
    const trimmedNote = typeof body.note === 'string' ? body.note.trim() : '';
    if (trimmedNote.length > MAX_DRAFT_NOTE_LENGTH) {
      return NextResponse.json(
        { error: `Заметка не должна превышать ${MAX_DRAFT_NOTE_LENGTH} символов` },
        { status: 400 },
      );
    }
    updateData.note = trimmedNote.length > 0 ? trimmedNote : null;
  }

  if (body.variants !== undefined) {
    const normalizedVariants = normalizeDraftVariantsInput(body.variants);
    if (!normalizedVariants.valid) {
      return NextResponse.json({ error: 'Некорректный формат вариантов черновика' }, { status: 400 });
    }
    updateData.variantsJson = normalizedVariants.value ? JSON.stringify(normalizedVariants.value) : null;
  }

  let nextReferenceIds: number[] | null = null;
  if (body.referencePostIds !== undefined) {
    const refParsed = parseReferencePostIds(body.referencePostIds);
    if (!refParsed.valid) {
      return NextResponse.json({ error: refParsed.error }, { status: 400 });
    }
    nextReferenceIds = refParsed.ids;
  }

  const hasPublication = body.publishedPostId !== undefined;
  const publishedPostId = body.publishedPostId === null ? null : parsePositiveIntId(body.publishedPostId);
  if (hasPublication && body.publishedPostId !== null && publishedPostId === null) {
    return NextResponse.json({ error: 'Некорректная публикация' }, { status: 400 });
  }

  try {
    const nicheCtx = await resolveRequestNiche(request, userId);
    if (nicheCtx.nicheId === null) {
      return draftNotFound();
    }
    const nicheId = nicheCtx.nicheId;

    if ((request.headers.has('X-Niche-Id') && request.headers.get('X-Niche-Id') !== String(nicheId)) ||
        (request.headers.has('X-Studio-User') && request.headers.get('X-Studio-User') !== String(userId))) {
      return NextResponse.json({ error: 'Изменился пользователь или ниша' }, { status: 403 });
    }
    const updated = await prisma.$transaction(async tx => {
      const scope = { id: draftId, userId, nicheId };
      const existing = await lockDraft(tx, scope, expectedRevision);
      if (existing instanceof NextResponse) {
        if (existing.status !== 409 || !request.headers.has('X-Studio-User')) return existing;
        const current = await tx.postDraft.findFirst({ where: scope, include: postDraftInclude(userId, nicheId) });
        if (!current) return draftNotFound();
        return NextResponse.json({
          error: 'Черновик уже изменён', draft: serializePostDraft(current),
        }, { status: 409 });
      }

      const content = parseContentPatch(body, existing.brief);
      if (content instanceof NextResponse) return content;
      Object.assign(updateData, content);

      if (nextReferenceIds !== null) {
        const refAccess = await verifyReferencePostsAccess(userId, nextReferenceIds, nicheId, tx);
        if (!refAccess.ok) {
          return NextResponse.json({ error: refAccess.error }, { status: refAccess.status });
        }
      }

      if (hasPublication && publishedPostId !== null) {
        const target = await preservePeerCheckpointsForPublication(tx, userId, publishedPostId, nicheId);
        if (!target) return null;
      }

      if (hasPublication) {
        updateData.publishedPost =
          publishedPostId === null ? { disconnect: true } : { connect: { id: publishedPostId } };
        updateData.publicationLinkedAt = publishedPostId === null ? null : new Date();
        if (publishedPostId !== null) {
          updateData.status = 'published';
        }
      }

      if (nextReferenceIds !== null) {
        updateData.references = {
          deleteMany: {},
          ...(nextReferenceIds.length > 0
            ? {
                create: nextReferenceIds.map((postId, position) => ({
                  postId,
                  position,
                })),
              }
            : {}),
        };
      }

      const draft = await tx.postDraft.update({
        where: scope,
        data: updateData,
        include: postDraftInclude(userId, nicheId),
      });
      if (Object.keys(content).length) {
        await recordDraftVersions(tx, draftId, draftContent(existing), draftContent(draft), versionReason);
      }
      return draft;
    });

    if (updated instanceof NextResponse) return updated;
    if (!updated) {
      return NextResponse.json(
        { error: 'Публикация недоступна или не относится к вашему каналу' },
        { status: 403 },
      );
    }

    const results = await loadDraftPublicationResults(userId, [updated], nicheId);
    metricsCache.invalidate();
    return NextResponse.json({
      draft: serializePostDraft(updated, results.get(updated.id)),
    });
  } catch (error) {
    logger.error('PATCH /api/posts/drafts/[id] error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось обновить черновик' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const context = await draftContext(request, params);
  if (context instanceof NextResponse) return context;
  const { userId, draftId } = context;

  try {
    const nicheCtx = await resolveRequestNiche(request, userId);
    if (nicheCtx.nicheId === null) {
      return draftNotFound();
    }
    const deleted = await prisma.postDraft.deleteMany({
      where: { id: draftId, userId, nicheId: nicheCtx.nicheId },
    });
    if (deleted.count === 0) {
      return draftNotFound();
    }
    metricsCache.invalidate();
    return NextResponse.json({ success: true, id: draftId });
  } catch (error) {
    logger.error('DELETE /api/posts/drafts/[id] error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось удалить черновик' }, { status: 500 });
  }
}
