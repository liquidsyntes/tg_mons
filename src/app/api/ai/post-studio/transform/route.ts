import { NextRequest, NextResponse } from 'next/server';
import { withAiOperation } from '@/lib/ai-operations/route';
import { handleAiRouteError } from '@/lib/ai-reports';
import {
  buildPostStudioTransformPrompt,
  isPostStudioTransformAiResult,
  parseOpenRouterJson,
  sanitizeEmDashDeep,
} from '@/lib/ai-studio-prompts';
import { verifyBearerToken } from '@/lib/auth';
import { loadMyChannelVoiceProfile } from '@/lib/my-channel-voice';
import { callOpenRouter, OPENROUTER_EDIT_TIMEOUT_MS } from '@/lib/openrouter';
import { isValidTargetFormat } from '@/lib/post-drafts';
import { inspectTelegramPostText } from '@/lib/telegram-post-limits';
import { resolveRequestNiche } from '@/lib/user-niches';
import type { PostDraftTargetFormat, PostStudioTransformAction } from '@/lib/types';

export const dynamic = 'force-dynamic';

const ALLOWED_ACTIONS = new Set<PostStudioTransformAction>([
  'shorten',
  'punch_hook',
  'adapt_voice',
  'add_cta',
  'structure_bullets',
]);

async function handlePost(request: NextRequest): Promise<Response> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (typeof body.action !== 'string' || !ALLOWED_ACTIONS.has(body.action as PostStudioTransformAction)) {
      return NextResponse.json({ error: 'Некорректное действие редактирования' }, { status: 400 });
    }
    const action = body.action as PostStudioTransformAction;
    const draftText = typeof body.draftText === 'string' ? body.draftText.trim() : '';
    if (!draftText || draftText.length > 8000) {
      return NextResponse.json(
        { error: 'Добавьте текст черновика (до 8000 символов)' },
        { status: 400 },
      );
    }

    const targetFormat: PostDraftTargetFormat = isValidTargetFormat(body.targetFormat)
      ? body.targetFormat
      : 'text';
    const instruction =
      typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 300) : undefined;

    let nicheId: number | null = null;
    if (auth.userId !== null) {
      const nicheCtx = await resolveRequestNiche(request, auth.userId);
      if (nicheCtx.nicheId === null) {
        return NextResponse.json(
          { error: 'Сначала создайте или выберите нишу' },
          { status: 400 },
        );
      }
      nicheId = nicheCtx.nicheId;
    }

    const voiceProfile = await loadMyChannelVoiceProfile(auth.userId, new Date(), undefined, nicheId);
    const prompt = buildPostStudioTransformPrompt({
      action,
      draftText,
      targetFormat,
      instruction,
      voiceProfile,
    });

    const rawResult = await callOpenRouter(prompt, { timeoutMs: OPENROUTER_EDIT_TIMEOUT_MS });
    let parsed: unknown;
    try {
      parsed = parseOpenRouterJson(rawResult);
    } catch {
      return NextResponse.json({ error: 'ИИ вернул невалидный JSON' }, { status: 500 });
    }

    const sanitized = sanitizeEmDashDeep(parsed);
    if (!isPostStudioTransformAiResult(sanitized, action)) {
      return NextResponse.json({ error: 'ИИ вернул некорректную структуру ответа' }, { status: 500 });
    }

    const result = {
      ...sanitized,
      action,
    };
    const inspection = inspectTelegramPostText(result.draftText, targetFormat);
    return NextResponse.json({
      result,
      inspection,
    });
  } catch (error: unknown) {
    return handleAiRouteError(error);
  }
}

export const POST = withAiOperation('post-transform', handlePost);
