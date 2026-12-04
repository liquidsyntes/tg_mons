import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { parsePositiveIntId } from '@/lib/post-drafts';
import { sendDraftPreviewForUser } from '@/lib/telegram-preview';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;
  if (auth.userId === null) {
    return NextResponse.json(
      { error: 'Отправка превью в Telegram-бот доступна только для пользовательской учётной записи' },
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
      return NextResponse.json(
        { error: 'Черновик не найден', code: 'draft_not_found' },
        { status: 404 },
      );
    }
    const result = await sendDraftPreviewForUser(auth.userId, {
      draftId,
      nicheId: nicheCtx.nicheId,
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
    logger.error('POST /api/posts/drafts/[id]/preview error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось отправить превью в Telegram-бот' }, { status: 500 });
  }
}
