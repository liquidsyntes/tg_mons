import { NextRequest, NextResponse } from 'next/server';
import {
  MAX_DRAFT_TEXT_LENGTH,
  MAX_DRAFT_TITLE_LENGTH,
  isValidTargetFormat,
  parsePositiveIntId,
} from '@/lib/post-drafts';
import { executeDraftPreview, requireDraftPreviewUserId } from './shared';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const userId = await requireDraftPreviewUserId(request);
  if (userId instanceof NextResponse) return userId;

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

  let draftId: number | null = null;
  if (body.draftId !== undefined && body.draftId !== null) {
    const parsedDraftId = parsePositiveIntId(body.draftId);
    if (parsedDraftId === null) {
      return NextResponse.json({ error: 'Некорректный ID черновика' }, { status: 400 });
    }
    draftId = parsedDraftId;
  }

  let title: string | null | undefined;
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
    title = trimmed.length > 0 ? trimmed : null;
  }

  let draftText: string | undefined;
  if (body.draftText !== undefined) {
    if (typeof body.draftText !== 'string') {
      return NextResponse.json({ error: 'Некорректный текст черновика' }, { status: 400 });
    }
    if (body.draftText.length > MAX_DRAFT_TEXT_LENGTH) {
      return NextResponse.json(
        { error: `Текст черновика не должен превышать ${MAX_DRAFT_TEXT_LENGTH} символов` },
        { status: 400 },
      );
    }
    draftText = body.draftText;
  }

  let targetFormat: 'text' | 'media' | undefined;
  if (body.targetFormat !== undefined) {
    if (!isValidTargetFormat(body.targetFormat)) {
      return NextResponse.json({ error: 'Некорректный формат поста (text | media)' }, { status: 400 });
    }
    targetFormat = body.targetFormat;
  }

  if (draftId === null && (draftText === undefined || draftText.trim().length === 0)) {
    return NextResponse.json(
      { error: 'Добавьте текст черновика перед отправкой превью' },
      { status: 400 },
    );
  }

  return executeDraftPreview(
    request,
    userId,
    { draftId, title, draftText, targetFormat },
    'POST /api/posts/drafts/preview',
  );
}
