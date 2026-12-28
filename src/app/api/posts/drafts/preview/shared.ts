import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { sendDraftPreviewForUser, type TelegramPreviewResult } from '@/lib/telegram-preview';
import type { PostDraftTargetFormat } from '@/lib/types';
import { resolveRequestNiche } from '@/lib/user-niches';

export interface DraftPreviewExecutionInput {
  draftId: number | null;
  title?: string | null;
  draftText?: string;
  targetFormat?: PostDraftTargetFormat;
}

export async function requireDraftPreviewUserId(
  request: NextRequest,
): Promise<number | NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;
  if (auth.userId === null) {
    return NextResponse.json(
      { error: 'Отправка превью в Telegram-бот доступна только для пользовательской учётной записи' },
      { status: 403 },
    );
  }
  return auth.userId;
}

export function handleDraftPreviewResponse(result: TelegramPreviewResult): NextResponse {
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
}

export async function executeDraftPreview(
  request: NextRequest,
  userId: number,
  input: DraftPreviewExecutionInput,
  logContext: string,
): Promise<NextResponse> {
  try {
    let nicheId: number | undefined;
    if (input.draftId !== null) {
      const nicheCtx = await resolveRequestNiche(request, userId);
      if (nicheCtx.nicheId === null) {
        return NextResponse.json(
          { error: 'Черновик не найден', code: 'draft_not_found' },
          { status: 404 },
        );
      }
      nicheId = nicheCtx.nicheId;
    }

    // Intentionally ignore any client-supplied chatId; recipient is resolved strictly from User profile.
    const result = await sendDraftPreviewForUser(userId, {
      ...(nicheId !== undefined ? { nicheId } : {}),
      ...input,
    });

    return handleDraftPreviewResponse(result);
  } catch (error) {
    logger.error(`${logContext} error:`, undefined, error);
    return NextResponse.json({ error: 'Не удалось отправить превью в Telegram-бот' }, { status: 500 });
  }
}
