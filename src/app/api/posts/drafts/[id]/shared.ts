import type { PostDraft, Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import type { DraftContent } from '@/lib/types';
import {
  MAX_DRAFT_TEXT_LENGTH, MAX_DRAFT_TITLE_LENGTH, isValidTargetFormat,
  parseDraftBrief, parsePositiveIntId, readDraftBrief,
} from '@/lib/post-drafts';

export function draftNotFound(): NextResponse {
  return NextResponse.json({ error: 'Черновик не найден' }, { status: 404 });
}

export async function draftContext(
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

export async function lockDraft(
  tx: Prisma.TransactionClient,
  scope: { id: number; userId: number; nicheId: number },
  expectedRevision?: number,
) {
  type LockedDraft = Pick<PostDraft, 'revision' | 'brief' | 'title' | 'draftText' | 'targetFormat'>;
  const [existing] = await tx.$queryRaw<LockedDraft[]>`
    SELECT revision, brief, title, draft_text AS "draftText", target_format AS "targetFormat"
    FROM post_drafts
    WHERE id = ${scope.id} AND user_id = ${scope.userId} AND niche_id = ${scope.nicheId}
    FOR UPDATE
  `;
  if (!existing) return draftNotFound();
  if (expectedRevision !== undefined && existing.revision !== expectedRevision) {
    return NextResponse.json({
      error: 'Черновик уже изменён. Скопируйте свой текст и откройте актуальную версию перед сохранением.',
    }, { status: 409 });
  }
  return existing;
}

export function parseContentPatch(
  body: Record<string, unknown>,
  currentBrief: Prisma.JsonValue,
): Partial<DraftContent> | NextResponse {
  const updateData: Partial<DraftContent> = {};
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

  if (body.targetFormat !== undefined) {
    if (!isValidTargetFormat(body.targetFormat)) {
      return NextResponse.json({ error: 'Некорректный формат поста (text | media)' }, { status: 400 });
    }
    updateData.targetFormat = body.targetFormat;
  }

  if (body.brief !== undefined) {
    const brief = parseDraftBrief(body.brief, readDraftBrief(currentBrief));
    if (!brief.valid) return NextResponse.json({ error: brief.error }, { status: 400 });
    updateData.brief = brief.value;
  }
  return updateData;
}
