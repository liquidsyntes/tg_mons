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
  POST_DRAFT_INCLUDE,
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

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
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

  const updateData: Prisma.PostDraftUpdateInput = {};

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
    const nicheCtx = await resolveRequestNiche(request, auth.userId);
    if (nicheCtx.nicheId === null) {
      return NextResponse.json({ error: 'Черновик не найден' }, { status: 404 });
    }
    const nicheId = nicheCtx.nicheId;

    const existing = await prisma.postDraft.findFirst({
      where: { id: draftId, userId: auth.userId, nicheId },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Черновик не найден' }, { status: 404 });
    }

    if (nextReferenceIds !== null) {
      const refAccess = await verifyReferencePostsAccess(auth.userId, nextReferenceIds, nicheId);
      if (!refAccess.ok) {
        return NextResponse.json({ error: refAccess.error }, { status: refAccess.status });
      }
    }

    const userId = auth.userId;
    const updated = await prisma.$transaction(async tx => {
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
        where: { id: draftId },
        data: updateData,
        include: POST_DRAFT_INCLUDE,
      });
    });

    if (!updated) {
      return NextResponse.json(
        { error: 'Публикация недоступна или не относится к вашему каналу' },
        { status: 403 },
      );
    }

    const results = await loadDraftPublicationResults(auth.userId, [updated], nicheId);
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

  try {
    const nicheCtx = await resolveRequestNiche(request, auth.userId);
    if (nicheCtx.nicheId === null) {
      return NextResponse.json({ error: 'Черновик не найден' }, { status: 404 });
    }
    const deleted = await prisma.postDraft.deleteMany({
      where: { id: draftId, userId: auth.userId, nicheId: nicheCtx.nicheId },
    });
    if (deleted.count === 0) {
      return NextResponse.json({ error: 'Черновик не найден' }, { status: 404 });
    }
    metricsCache.invalidate();
    return NextResponse.json({ success: true, id: draftId });
  } catch (error) {
    logger.error('DELETE /api/posts/drafts/[id] error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось удалить черновик' }, { status: 500 });
  }
}
