import { NextRequest, NextResponse } from 'next/server';
import { withAiOperation } from '@/lib/ai-operations/route';
import { handleAiRouteError } from '@/lib/ai-reports';
import {
  buildPostStudioTransformPrompt,
  parseOpenRouterJson,
  sanitizeEmDashDeep,
} from '@/lib/ai-studio-prompts';
import { isPostStudioTransformAiResult, isStudioAdvice, studioResultError } from '@/lib/studio-results';
import { verifyBearerToken } from '@/lib/auth';
import { loadMyChannelVoiceProfile } from '@/lib/my-channel-voice';
import { callOpenRouter, OPENROUTER_EDIT_TIMEOUT_MS } from '@/lib/openrouter';
import { parseStudioInput } from '@/lib/ai-operations/studio-input';
import { buildStudioFragment } from '@/lib/studio-fragment';
import { inspectTelegramPostText } from '@/lib/telegram-post-limits';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

async function handlePost(request: NextRequest): Promise<Response> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;

  try {
    const input = parseStudioInput('post-transform', await request.json());
    if (!('kind' in input) || input.kind !== 'post-transform') return NextResponse.json({ error: input.error }, { status: 400 });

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
      ...input,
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
    if (input.selection) {
      const candidate = buildStudioFragment(input.draftText, input.selection, input.targetFormat, sanitized);
      if ('error' in candidate) return NextResponse.json(candidate, { status: 502 });
      return NextResponse.json({ result: candidate.result, inspection: candidate.inspection });
    }
    if (input.advice) {
      if (!isStudioAdvice(sanitized)) return NextResponse.json({ error: 'Некорректный ответ редактора' }, { status: 500 });
      const { kind, summary, channelVoiceNotes } = sanitized;
      return NextResponse.json({ result: { kind, summary, channelVoiceNotes } });
    }
    const action = input.action ?? 'custom';
    if (!isPostStudioTransformAiResult(sanitized, action)) {
      return NextResponse.json({ error: studioResultError(sanitized) }, { status: 500 });
    }

    const { draftText, summary, hooks, ctas, channelVoiceNotes } = sanitized;
    const result = { action, draftText, summary, hooks, ctas, channelVoiceNotes };
    const inspection = inspectTelegramPostText(result.draftText, input.targetFormat);
    return NextResponse.json({
      result,
      inspection,
    });
  } catch (error: unknown) {
    return handleAiRouteError(error);
  }
}

export const POST = withAiOperation('post-transform', handlePost);
