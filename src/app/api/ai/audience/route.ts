import { AI_DAYS_ERROR, isValidAiDays, parseAiRecordId } from '@/lib/ai-operations/payload';
import { withAiOperation } from '@/lib/ai-operations/route';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyBearerToken } from '@/lib/auth';
import { callOpenRouter } from '@/lib/openrouter';
import { handleAiRouteError, saveAiReport } from '@/lib/ai-reports';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

async function handlePost(req: NextRequest) {
  try {
    const authCheck = await verifyBearerToken(req);
    if (!authCheck.authorized) return authCheck.response;
    const { channelId: rawChannelId, days = 7 }: { channelId?: unknown; days?: unknown } = await req.json();
    const channelId = parseAiRecordId(rawChannelId);
    if (channelId === null) {
      return NextResponse.json({ error: 'channelId обязателен' }, { status: 400 });
    }
    if (!isValidAiDays(days)) {
      return NextResponse.json({ error: AI_DAYS_ERROR }, { status: 400 });
    }

    // Достаем посты канала за последние X дней
    const dateLimit = new Date();
    dateLimit.setDate(dateLimit.getDate() - days);

    const posts = await prisma.post.findMany({
      where: {
        channelId,
        publishedAt: { gte: dateLimit },
        text: { not: null }
      },
      orderBy: { publishedAt: 'desc' },
      take: 20
    });

    if (posts.length === 0) {
      return NextResponse.json({ error: 'Нет текстовых постов для анализа' }, { status: 400 });
    }

    const postsText = posts.map(p => p.text).join('\n---\n');

    const prompt = `
Проанализируй контент этого Telegram-канала и составь подробный портрет его предполагаемой целевой аудитории.

Тексты последних постов:
${postsText}

Твоя задача - выяснить, ДЛЯ КОГО пишется этот контент, какие у этих людей боли, интересы, уровень дохода и возраст.

ЯЗЫК ОТВЕТА (ОБЯЗАТЕЛЬНО)
- Весь отчёт формируй СТРОГО на русском языке, независимо от языка исходных постов и контента канала.
- Приводимые цитаты из постов оставляй на языке оригинала (как написаны в постах).
- Все заголовки, описания, выводы, рекомендации, метки - только на русском.

Ответь строго в формате JSON, используя следующую структуру:
{
  "demographics": {
    "age": "Примерный возраст",
    "gender": "Преобладающий пол (если есть)",
    "income": "Уровень дохода (предполагаемый)",
    "geo": "География (если прослеживается)"
  },
  "psychographics": {
    "interests": ["Интерес 1", "Интерес 2", "Интерес 3"],
    "values": ["Ценность 1", "Ценность 2"],
    "fears": ["Страх/Боль 1", "Страх/Боль 2"]
  },
  "behavior": {
    "contentConsumption": "Как они потребляют контент (на бегу, вдумчиво читают лонгриды, ищут мемы и т.д.)",
    "engagementReason": "Почему они подписаны на этот канал? Что он им дает?"
  },
  "summary": "Краткое резюме (1-2 предложения) - кто этот типичный подписчик."
}
`;

    const result = await callOpenRouter(prompt);
    const nicheCtx = authCheck.userId !== null ? await resolveRequestNiche(req, authCheck.userId) : null;
    await saveAiReport(channelId, 'audience', result, authCheck.userId, nicheCtx?.nicheId ?? null);
    return NextResponse.json({ audience: result });
  } catch (error: unknown) {
    return handleAiRouteError(error);
  }
}
export const POST = withAiOperation('audience', handlePost);
