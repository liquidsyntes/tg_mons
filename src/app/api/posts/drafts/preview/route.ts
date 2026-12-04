import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { logger } from '@/lib/logger';
import {
  MAX_DRAFT_TEXT_LENGTH,
  MAX_DRAFT_TITLE_LENGTH,
  isValidTargetFormat,
  parsePositiveIntId,
} from '@/lib/post-drafts';
import { sendDraftPreviewForUser } from '@/lib/telegram-preview';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;
  if (auth.userId === null) {
    return NextResponse.json(
      { error: 'Отправка превью в Telegram-бот доступна только для пользовательской учётной записи' },
      { status: 403 },
    );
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

  try {
    let nicheId: number | undefined;
    if (draftId !== null) {
      const nicheCtx = await resolveRequestNiche(request, auth.userId);
      if (nicheCtx.nicheId === null) {
        return NextResponse.json(
          { error: 'Черновик не найден', code: 'draft_not_found' },
          { status: 404 },
        );
      }
      nicheId = nicheCtx.nicheId;
    }

    // Intentionally ignore any client-supplied chatId; recipient is resolved strictly from User profile.
    const result = await sendDraftPreviewForUser(auth.userId, {
      ...(nicheId !== undefined ? { nicheId } : {}),
      draftId,
      title,
      draftText,
      targetFormat,
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          code: result.code,
          ...(result.inspection ? { inspection: result.inspection } : {}),
        },
        { status: result.status },
      );
    }

    return NextResponse.json({
      ok: true,
      chatIdMasked: result.chatIdMasked,
      messageId: result.messageId,
      inspection: result.inspection,
    });
  } catch (error) {
    logger.error('POST /api/posts/drafts/preview error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось отправить превью в Telegram-бот' }, { status: 500 });
  }
}
