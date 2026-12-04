import { NextRequest, NextResponse } from 'next/server';
import { withAiOperation } from '@/lib/ai-operations/route';
import { handleAiRouteError } from '@/lib/ai-reports';
import {
  buildPostStudioDraftPrompt,
  isPostStudioDraftAiResult,
  parseOpenRouterJson,
  sanitizeEmDashDeep,
} from '@/lib/ai-studio-prompts';
import { verifyBearerToken } from '@/lib/auth';
import { loadPostsAnatomy } from '@/lib/metrics/post-anatomy';
import { loadMyChannelVoiceProfile } from '@/lib/my-channel-voice';
import { callOpenRouter, OPENROUTER_LONG_TIMEOUT_MS } from '@/lib/openrouter';
import { isValidTargetFormat, parseReferencePostIds } from '@/lib/post-drafts';
import { inspectTelegramPostText } from '@/lib/telegram-post-limits';
import { resolveRequestNiche } from '@/lib/user-niches';
import type { PostDraftTargetFormat } from '@/lib/types';

export const dynamic = 'force-dynamic';

async function handlePost(request: NextRequest): Promise<Response> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const refsParsed = parseReferencePostIds(body.referencePostIds);
    if (!refsParsed.valid) {
      return NextResponse.json({ error: refsParsed.error }, { status: 400 });
    }

    const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 600) : '';
    const angle = typeof body.angle === 'string' ? body.angle.trim().slice(0, 300) : undefined;
    const draftText = typeof body.draftText === 'string' ? body.draftText.trim() : undefined;
    const targetFormat: PostDraftTargetFormat = isValidTargetFormat(body.targetFormat)
      ? body.targetFormat
      : 'text';

    if (refsParsed.ids.length === 0 && !topic) {
      return NextResponse.json(
        { error: 'Укажите тему поста или выберите от 1 до 5 референсных постов' },
        { status: 400 },
      );
    }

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
      refsParsed.ids.length > 0
        ? loadPostsAnatomy(refsParsed.ids, auth.userId, new Date(), nicheId)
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
      topic,
      angle,
      draftText,
      targetFormat,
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
      return NextResponse.json({ error: 'ИИ вернул некорректную структуру ответа' }, { status: 500 });
    }

    const inspection = inspectTelegramPostText(sanitized.draftText, targetFormat);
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
