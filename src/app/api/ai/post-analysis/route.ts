import { NextRequest, NextResponse } from 'next/server';
import { withAiOperation } from '@/lib/ai-operations/route';
import { handleAiRouteError } from '@/lib/ai-reports';
import { verifyBearerToken } from '@/lib/auth';
import {
  loadPostsAnatomy,
  parseAnalyzePostIds,
  POST_EXTENDED_SIGNAL_LABELS,
} from '@/lib/metrics/post-anatomy';
import { resolveRequestNiche } from '@/lib/user-niches';
import { callOpenRouter, OPENROUTER_LONG_TIMEOUT_MS } from '@/lib/openrouter';
import type {
  AnalyzedPostAnatomy,
  PostAnalysisAiBreakdown,
  PostAnalysisAiResult,
  PostAnalysisAiTakeaway,
  PostAnalysisReportMeta,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

const MAX_POST_TEXT_FOR_PROMPT = 3500;

function sanitizeEmDash<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replaceAll('\u2014', '-') as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeEmDash(item)) as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = sanitizeEmDash(entry);
    }
    return out as T;
  }
  return value;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isPostBreakdown(
  value: unknown,
  allowedPostIds: ReadonlySet<number>,
): value is PostAnalysisAiBreakdown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.postId === 'number' &&
    Number.isSafeInteger(record.postId) &&
    allowedPostIds.has(record.postId) &&
    typeof record.hookMechanism === 'string' &&
    record.hookMechanism.trim().length > 0 &&
    typeof record.quote === 'string' &&
    typeof record.structureFlow === 'string' &&
    record.structureFlow.trim().length > 0 &&
    isStringArray(record.triggers) &&
    isStringArray(record.weaknesses)
  );
}

function isPostTakeaway(
  value: unknown,
  allowedPostIds: ReadonlySet<number>,
): value is PostAnalysisAiTakeaway {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.referencePostId === 'number' &&
    Number.isSafeInteger(record.referencePostId) &&
    allowedPostIds.has(record.referencePostId) &&
    typeof record.headline === 'string' &&
    record.headline.trim().length > 0 &&
    typeof record.format === 'string' &&
    record.format.trim().length > 0 &&
    typeof record.hook === 'string' &&
    record.hook.trim().length > 0 &&
    typeof record.outline === 'string' &&
    record.outline.trim().length > 0
  );
}

function isPostAnalysisAiResult(
  value: unknown,
  expectedPostIds: readonly number[],
): value is PostAnalysisAiResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (
    typeof record.verdict !== 'string' ||
    !record.verdict.trim() ||
    typeof record.performanceSummary !== 'string' ||
    !record.performanceSummary.trim()
  ) {
    return false;
  }

  const allowedIds = new Set(expectedPostIds);
  if (
    !Array.isArray(record.postBreakdowns) ||
    record.postBreakdowns.length === 0 ||
    !record.postBreakdowns.every((item) => isPostBreakdown(item, allowedIds))
  ) {
    return false;
  }

  if (expectedPostIds.length > 1) {
    const synth = record.comparativeSynthesis;
    if (!synth || typeof synth !== 'object' || Array.isArray(synth)) return false;
    const s = synth as Record<string, unknown>;
    const validLeader =
      s.leaderPostId === null ||
      (typeof s.leaderPostId === 'number' &&
        Number.isSafeInteger(s.leaderPostId) &&
        allowedIds.has(s.leaderPostId));
    if (
      !validLeader ||
      typeof s.sharedPattern !== 'string' ||
      !s.sharedPattern.trim() ||
      typeof s.keyDifference !== 'string' ||
      !s.keyDifference.trim()
    ) {
      return false;
    }
  } else if (
    record.comparativeSynthesis !== undefined &&
    record.comparativeSynthesis !== null
  ) {
    return false;
  }

  if (
    !Array.isArray(record.takeaways) ||
    record.takeaways.length === 0 ||
    !record.takeaways.every((item) => isPostTakeaway(item, allowedIds))
  ) {
    return false;
  }

  return true;
}

function summarizeImpulseForPrompt(post: AnalyzedPostAnatomy): string {
  if (!post.hasHourlyImpulseData) {
    return 'почасовые данные отклика за 48ч отсутствуют';
  }
  const first6h = post.hourlyImpulse.slice(0, 6);
  const first6Reactions = first6h.reduce((sum, p) => sum + p.reactionsAdded, 0);
  const first6Forwards = first6h.reduce((sum, p) => sum + p.forwardsAdded, 0);
  const totalReactions = post.hourlyImpulse.reduce((sum, p) => sum + p.reactionsAdded, 0);
  const totalForwards = post.hourlyImpulse.reduce((sum, p) => sum + p.forwardsAdded, 0);
  return `первые 6ч: +${first6Reactions} реакций и +${first6Forwards} пересылок (за 48ч: +${totalReactions} реакций, +${totalForwards} пересылок)`;
}

function formatPostBlockForPrompt(post: AnalyzedPostAnatomy): string {
  const viewsText = post.metrics.views !== null ? String(post.metrics.views) : 'н/д';
  const multText =
    post.baseline.status === 'ready' && post.baseline.viewsMultiplier !== null
      ? `${post.baseline.viewsMultiplier}x к 30д медиане канала (${post.baseline.medianViews ?? 'н/д'})`
      : 'база канала недостаточна (<5 постов)';
  const errText = post.metrics.err !== null ? `${post.metrics.err.toFixed(2)}%` : 'н/д';
  const errDeltaText =
    post.baseline.status === 'ready' && post.baseline.errDelta !== null
      ? `${post.baseline.errDelta >= 0 ? '+' : ''}${post.baseline.errDelta.toFixed(2)} п.п. к медиане`
      : 'н/д';
  const fwdRate =
    post.baseline.forwardRatePer1k !== null ? `${post.baseline.forwardRatePer1k}/1000 просм.` : 'н/д';
  const signalsList =
    post.textAnatomy.signals.length > 0
      ? post.textAnatomy.signals.map((sig) => POST_EXTENDED_SIGNAL_LABELS[sig]).join(', ')
      : 'явные структурные маркеры не выявлены';
  const body = post.text?.trim()
    ? post.text.trim().slice(0, MAX_POST_TEXT_FOR_PROMPT)
    : '[Публикация без текстовой подписи]';

  return [
    `[Пост ID=${post.id}] Канал: "${post.channel.title}" | Дата: ${post.publishedAt} | Реклама: ${post.isAd ? 'да' : 'нет'}`,
    `Метрики: просмотры ${viewsText} (${multText}); ERR ${errText} (${errDeltaText}); пересылки ${post.metrics.forwards ?? 'н/д'} (${fwdRate}); комментарии ${post.metrics.comments ?? 'н/д'}`,
    `Кривая импульса: ${summarizeImpulseForPrompt(post)}`,
    `Текст (${post.textAnatomy.utf16Length} UTF-16 симв., абзацев: ${post.textAnatomy.paragraphsCount}): ${signalsList}`,
    `Текст публикации:\n${body}`,
  ].join('\n');
}

async function handlePost(req: NextRequest): Promise<Response> {
  try {
    const authCheck = await verifyBearerToken(req);
    if (!authCheck.authorized) return authCheck.response;

    const body: unknown = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Некорректные параметры запроса' }, { status: 400 });
    }

    const postIds = parseAnalyzePostIds((body as Record<string, unknown>).postIds);
    if (postIds === null) {
      return NextResponse.json(
        { error: 'Выберите от 1 до 5 публикаций для AI-разбора' },
        { status: 400 },
      );
    }

    let nicheId: number | null = null;
    if (authCheck.userId !== null) {
      const nicheCtx = await resolveRequestNiche(req, authCheck.userId);
      if (nicheCtx.nicheId === null) {
        return NextResponse.json({ error: 'Нет доступа к каналу публикации' }, { status: 403 });
      }
      nicheId = nicheCtx.nicheId;
    }

    const loaded =
      authCheck.userId !== null
        ? await loadPostsAnatomy(postIds, authCheck.userId, new Date(), nicheId)
        : await loadPostsAnatomy(postIds, authCheck.userId);
    if (loaded.status === 'not_found') {
      return NextResponse.json({ error: 'Одна или несколько публикаций не найдены' }, { status: 404 });
    }
    if (loaded.status === 'forbidden') {
      return NextResponse.json({ error: 'Нет доступа к каналу публикации' }, { status: 403 });
    }

    const { posts, myChannelGuidance } = loaded.data;
    if (!posts.some((post) => Boolean(post.text?.trim()))) {
      return NextResponse.json(
        { error: 'Выбранные публикации не содержат текста для AI-разбора' },
        { status: 400 },
      );
    }

    const myChannelBlock = myChannelGuidance
      ? `ОРИЕНТИР ДЛЯ «МОЕГО КАНАЛА» (${myChannelGuidance.channelTitle}): ${myChannelGuidance.summaryText}`
      : 'МОЙ КАНАЛ: не назначен (давай универсальные авторские рекомендации по адаптации).';

    const comparativeInstruction =
      posts.length > 1
        ? '"comparativeSynthesis": { "leaderPostId": число_id_лидера_или_null, "sharedPattern": "Общий приём или закономерность между постами", "keyDifference": "За счёт чего лидер подборки обошёл остальные публикации" },'
        : '"comparativeSynthesis": null,';

    const prompt = `
Ты опытный редактор, контент-стратег и аналитик Telegram-каналов.

ЗАДАЧА
Проведи точечный разбор ${posts.length === 1 ? 'выбранной публикации' : `подборки из ${posts.length} выбранных публикаций`}.
Объясни с опорой на реальные метрики против 30-дневной нормы канала, за счёт какого зачина (хука), структуры, психологических триггеров и подачи пост сработал выше или ниже нормы, и сформулируй 2-3 конкретные идеи для адаптации в авторском канале.

${myChannelBlock}

ИСХОДНЫЕ ДАННЫЕ ПО ПОСТАМ
${posts.map(formatPostBlockForPrompt).join('\n\n---\n\n')}

ЖЕСТКИЕ ПРАВИЛА АНАЛИЗА И АНТИ-СИКОФАНСИИ
- Опирайся СТРОГО на предоставленные тексты и цифры. Не выдумывай факты, каналы и показатели.
- Если пост собрал меньше нормы канала (<0.8x к медиане просмотров или заметно ниже медианного ERR), честно назови его слабые места и причину провала; никогда не хвали слабый пост ради вежливости.
- В поле "quote" приводи точную короткую цитату из текста поста на языке оригинала (если у поста нет текста, верни пустую строку "").
- Все выводы, названия и рекомендации пиши СТРОГО на русском языке.
- НИКОГДА не используй длинное тире (символ U+2014) - используй только обычный дефис "-".
- Для каждого поста из списка [${postIds.join(', ')}] создай ровно один элемент в postBreakdowns с его точным числовым postId.
- В takeaways укажи 2-3 прикладные идеи с точным referencePostId из [${postIds.join(', ')}].

ФОРМАТ ОТВЕТА (JSON)
Ответь СТРОГО валидным JSON объектом без markdown-обертки:
{
  "verdict": "Главный редакционный вывод (2-3 предложения без воды)",
  "performanceSummary": "Краткая сводка отклонения от нормы каналов по цифрам",
  "postBreakdowns": [
    {
      "postId": ${postIds[0]},
      "hookMechanism": "Как устроен первый экран/хук и почему он цепляет или не цепляет",
      "quote": "Точная короткая цитата из поста",
      "structureFlow": "Как удерживается внимание от зачина к финалу",
      "triggers": ["Триггер 1", "Триггер 2"],
      "weaknesses": ["Слабое место или риск 1"]
    }
  ],
  ${comparativeInstruction}
  "takeaways": [
    {
      "referencePostId": ${postIds[0]},
      "headline": "Рабочий заголовок идеи для своего поста",
      "format": "Формат и ориентир длины",
      "hook": "Готовый заход (первые 1-2 предложения)",
      "outline": "Краткий план поста из 3-4 тезисов"
    }
  ]
}
`;

    const rawResult = await callOpenRouter(prompt, { timeoutMs: OPENROUTER_LONG_TIMEOUT_MS });
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawResult);
    } catch {
      return NextResponse.json({ error: 'ИИ вернул невалидный JSON' }, { status: 500 });
    }

    const sanitized = sanitizeEmDash(parsed);
    if (!isPostAnalysisAiResult(sanitized, postIds)) {
      return NextResponse.json({ error: 'ИИ вернул невалидный JSON' }, { status: 500 });
    }

    const uniqueChannelIds: number[] = [];
    const uniqueChannelTitles: string[] = [];
    const seenChannelIds = new Set<number>();
    for (const post of posts) {
      if (!seenChannelIds.has(post.channel.id)) {
        seenChannelIds.add(post.channel.id);
        uniqueChannelIds.push(post.channel.id);
        uniqueChannelTitles.push(post.channel.title);
      }
    }

    const meta: PostAnalysisReportMeta = {
      postIds,
      channelIds: uniqueChannelIds,
      channelTitles: uniqueChannelTitles,
      generatedAt: new Date().toISOString(),
      myChannelTitle: myChannelGuidance?.channelTitle ?? null,
    };

    return NextResponse.json({ analysis: sanitized, meta });
  } catch (error: unknown) {
    return handleAiRouteError(error);
  }
}

export const POST = withAiOperation('post-analysis', handlePost);
