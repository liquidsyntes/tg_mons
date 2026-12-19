import { NextRequest, NextResponse } from 'next/server';
import { withAiOperation } from '@/lib/ai-operations/route';
import { handleAiRouteError } from '@/lib/ai-reports';
import {
  buildPostStudioDraftPrompt,
  parseOpenRouterJson,
  sanitizeEmDashDeep,
} from '@/lib/ai-studio-prompts';
import { isPostStudioDraftAiResult, studioResultError } from '@/lib/studio-results';
import { verifyBearerToken } from '@/lib/auth';
import { loadPostsAnatomy } from '@/lib/metrics/post-anatomy';
import { loadMyChannelVoiceProfile } from '@/lib/my-channel-voice';
import { callOpenRouter, OPENROUTER_LONG_TIMEOUT_MS } from '@/lib/openrouter';
import { parseStudioInput } from '@/lib/ai-operations/studio-input';
import { inspectTelegramPostText } from '@/lib/telegram-post-limits';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

async function handlePost(request: NextRequest): Promise<Response> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;

  try {
    const input = parseStudioInput('post-draft', await request.json());
    if (!('kind' in input) || input.kind !== 'post-draft') return NextResponse.json({ error: input.error }, { status: 400 });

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

    const [loadedAnatomy, voiceProfile] = await Promise.all([
      input.referencePostIds.length > 0
        ? loadPostsAnatomy(input.referencePostIds, auth.userId, new Date(), nicheId)
        : Promise.resolve(null),
      loadMyChannelVoiceProfile(auth.userId, new Date(), undefined, nicheId),
    ]);

    if (loadedAnatomy) {
      if (loadedAnatomy.status === 'not_found') {
        return NextResponse.json({ error: 'Референсные публикации не найдены' }, { status: 404 });
      }
      if (loadedAnatomy.status === 'forbidden') {
        return NextResponse.json({ error: 'Нет доступа к каналу одной из публикаций' }, { status: 403 });
      }
    }

    const references = loadedAnatomy?.status === 'ok' ? loadedAnatomy.data.posts : [];

    const prompt = buildPostStudioDraftPrompt({
      ...input,
      references,
      voiceProfile,
    });

    const rawResult = await callOpenRouter(prompt, { timeoutMs: OPENROUTER_LONG_TIMEOUT_MS });
    let parsed: unknown;
    try {
      parsed = parseOpenRouterJson(rawResult);
    } catch {
      return NextResponse.json({ error: 'ИИ вернул невалидный JSON' }, { status: 500 });
    }

    const sanitized = sanitizeEmDashDeep(parsed);
    if (!isPostStudioDraftAiResult(sanitized)) {
      return NextResponse.json({ error: studioResultError(sanitized) }, { status: 500 });
    }

    const inspection = inspectTelegramPostText(sanitized.draftText, input.targetFormat);
    return NextResponse.json({
      result: sanitized,
      inspection,
      voiceProfile,
    });
  } catch (error: unknown) {
    return handleAiRouteError(error);
  }
}

export const POST = withAiOperation('post-draft', handlePost);
