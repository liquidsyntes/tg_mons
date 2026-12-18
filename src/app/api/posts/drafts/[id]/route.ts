import type { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { metricsCache } from '@/lib/cache';
import { isValidContentPlanStatus } from '@/lib/metrics/content-plan';
import { loadDraftPublicationResults } from '@/lib/publication-results';
import { resolveRequestNiche } from '@/lib/user-niches';
import {
  MAX_DRAFT_NOTE_LENGTH,
  MAX_DRAFT_TEXT_LENGTH,
  MAX_DRAFT_TITLE_LENGTH,
  parseDraftBrief,
  postDraftInclude,
  readDraftBrief,
  isValidTargetFormat,
  normalizeDraftVariantsInput,
  parsePlannedForDate,
  parsePositiveIntId,
  parseReferencePostIds,
  preservePeerCheckpointsForPublication,
  serializePostDraft,
  verifyReferencePostsAccess,
} from '@/lib/post-drafts';

export const dynamic = 'force-dynamic';

function draftNotFound(): NextResponse {
  return NextResponse.json({ error: 'Черновик не найден' }, { status: 404 });
}

async function draftContext(
  request: NextRequest,
  params: Promise<{ id: string }>,
): Promise<NextResponse | { userId: number; draftId: number }> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;
  if (auth.userId === null) {
    return NextResponse.json(
      { error: 'Черновики студии доступны только для пользовательской учётной записи' },
      { status: 403 },
    );
  }

  const { id } = await params;
  const draftId = parsePositiveIntId(id);
  if (draftId === null) {
    return NextResponse.json({ error: 'Некорректный ID черновика' }, { status: 400 });
  }
  return { userId: auth.userId, draftId };
}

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

  const { expectedRevision } = body;
  if (
    expectedRevision !== undefined &&
    (typeof expectedRevision !== 'number' || parsePositiveIntId(expectedRevision) === null)
  ) {
    return NextResponse.json({ error: 'Некорректная редакция черновика' }, { status: 400 });
  }

  const updateData: Prisma.PostDraftUpdateInput = { revision: { increment: 1 } };

  if (body.title !== undefined) {
    if (body.title !== null && typeof body.title !== 'string') {
      return NextResponse.json({ error: 'Некорректный заголовок черновика' }, { status: 400 });
    }
    const trimmed = typeof body.title === 'string' ? body.title.trim() : '';
    if (trimmed.length > MAX_DRAFT_TITLE_LENGTH) {
      return NextResponse.json(
        { error: `Заголовок не должен превышать ${MAX_DRAFT_TITLE_LENGTH} символов` },
        { status: 400 },
      );
    }
    updateData.title = trimmed.length > 0 ? trimmed : null;
  }

  if (body.draftText !== undefined) {
    if (body.draftText !== null && typeof body.draftText !== 'string') {
      return NextResponse.json({ error: 'Некорректный текст черновика' }, { status: 400 });
    }
    const text = typeof body.draftText === 'string' ? body.draftText.trim() : '';
    if (text.length > MAX_DRAFT_TEXT_LENGTH) {
      return NextResponse.json(
        { error: `Текст черновика не должен превышать ${MAX_DRAFT_TEXT_LENGTH} символов` },
        { status: 400 },
      );
    }
    updateData.draftText = text;
  }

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

  if (body.targetFormat !== undefined) {
    if (!isValidTargetFormat(body.targetFormat)) {
      return NextResponse.json({ error: 'Некорректный формат поста (text | media)' }, { status: 400 });
    }
    updateData.targetFormat = body.targetFormat;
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

    const updated = await prisma.$transaction(async tx => {
      // Блокируем до чтения брифа и любых побочных записей, включая legacy PATCH.
      const [existing] = await tx.$queryRaw<{ revision: number; brief: Prisma.JsonValue }[]>`
        SELECT revision, brief FROM post_drafts
        WHERE id = ${draftId} AND user_id = ${userId} AND niche_id = ${nicheId}
        FOR UPDATE
      `;
      if (!existing) return draftNotFound();
      if (expectedRevision !== undefined && existing.revision !== expectedRevision) {
        return NextResponse.json({
          error: 'Черновик уже изменён. Скопируйте свой текст и откройте актуальную версию перед сохранением.',
        }, { status: 409 });
      }

      if (body.brief !== undefined) {
        const brief = parseDraftBrief(body.brief, readDraftBrief(existing.brief));
        if (!brief.valid) return NextResponse.json({ error: brief.error }, { status: 400 });
        updateData.brief = brief.value;
      }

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

      return tx.postDraft.update({
        where: { id: draftId, userId, nicheId },
        data: updateData,
        include: postDraftInclude(userId, nicheId),
      });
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
