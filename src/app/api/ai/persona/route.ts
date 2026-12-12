import { parseAiRecordId } from '@/lib/ai-operations/payload';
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
    if (authCheck.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Доступно только администратору' }, { status: 403 });
    }
    const { channelId: rawChannelId }: { channelId?: unknown } = await req.json();
    const channelId = parseAiRecordId(rawChannelId);
    if (channelId === null) {
      return NextResponse.json({ error: 'channelId обязателен' }, { status: 400 });
    }

    // Достаем последние 30 постов независимо от даты
    const posts = await prisma.post.findMany({
      where: {
        channelId,
        text: { not: null }
      },
      orderBy: { publishedAt: 'desc' },
      take: 30
    });

    if (posts.length === 0) {
      return NextResponse.json({ error: 'Нет текстовых постов для анализа' }, { status: 400 });
    }

    const postsText = posts.map(p => p.text).join('\n---\n');

    const prompt = `
Проанализируй контент этого Telegram-канала и составь подробный психологический портрет личности его владельца/автора.
Даже если авторов несколько или это корпоративный канал, анализируй его как единую "личность" или "бренд-персону", стоящую за контентом.

Особое внимание удели анализу через призму BDSM-тематики (доминантность, сабмиссивность, склонности, роли, архетипы), но сочетай это с глубоким общим психологическим портретом.

Тексты последних 30 постов:
${postsText}

ЯЗЫК ОТВЕТА (ОБЯЗАТЕЛЬНО)
- Весь отчёт формируй СТРОГО на русском языке.
- Приводимые цитаты из постов оставляй на языке оригинала.
- Все ключи JSON должны быть на английском, а значения - на русском.

ШКАЛА НАРЦИССИЗМА (ОБЯЗАТЕЛЬНО ИСПОЛЬЗУЙ ЭТУ ЛОГИКУ)
Оцени уровень нарциссизма по контенту от 1 до 100 баллов и присвой статус строго по диапазону:
- 1–15: "есть шанс на выздоровление"
- 16–30: "рекомендуется стационар"
- 31–50: "может вызывать желание уебать"
- 51–65: "пациент закрытого отделения"
- 66–85: "опасность для окружающих"
- 86–100: "сдать в поликлинику на опыты"
Баллы и статус должны строго соответствовать друг другу согласно диапазонам выше.

Ответь строго в формате JSON, используя следующую структуру:
{
  "corePersonality": {
    "archetype": "Психологический архетип (например, 'Строгий наставник', 'Заботливый доминант', 'Мятежник')",
    "temperament": "Темперамент и стиль общения (например, холерик-экспрессивный, холодный аналитик)",
    "dominanceLevel": "Оценка уровня доминантности (от 1 до 10) с кратким пояснением",
    "bdsmRole": "Предполагаемая BDSM роль (Доминант, Саб, Свитч и т.д.) или склонность, исходя из тона и смыслов",
    "narcissismLevel": {
      "score": "Числовой балл от 1 до 100",
      "status": "Подпись строго по шкале из инструкции выше, соответствующая баллу",
      "reasoning": "Краткое обоснование (2-3 предложения) - на основании каких признаков в постах поставлена такая оценка"
    }
  },
  "psychologicalTraits": {
    "strengths": ["Сильная черта 1", "Сильная черта 2"],
    "weaknesses": ["Слабость/тень 1", "Слабость/тень 2"],
    "triggers": ["Что его триггерит/злит", "Что вызывает радость/удовлетворение"]
  },
  "fears": {
    "explicitFears": ["Страхи, которые автор проговаривает прямо, если есть"],
    "hiddenFears": ["Скрытые/неосознаваемые страхи, которые считываются между строк"],
    "copingMechanism": "Как автор справляется со страхами или маскирует их в контенте (юмор, агрессия, контроль, избегание и т.д.)"
  },
  "moneyAndSuccessAttitude": {
    "relationToMoney": "Как автор относится к деньгам (демонстративность, тревожность, пренебрежение, расчётливость и т.д.)",
    "relationToSuccess": "Как определяет и демонстрирует успех - через статус, признание, свободу, власть и т.д.",
    "flexingLevel": "Оценка уровня демонстративного потребления/флекса (от 1 до 10) с кратким пояснением"
  },
  "communicationStyle": {
    "tone": "Тон общения с аудиторией (например, покровительственный, на равных, обучающий, агрессивный)",
    "manipulation": "Использует ли манипуляции, чувство вины, поощрения? Как именно?",
    "boundaries": "Как выстраивает личные границы с читателями?"
  },
  "summary": "Краткое резюме (3-4 предложения) - общая психологическая оценка личности, стоящей за каналом."
}
`;

    const result = await callOpenRouter(prompt);
    const nicheCtx = authCheck.userId !== null ? await resolveRequestNiche(req, authCheck.userId) : null;
    await saveAiReport(channelId, 'persona', result, authCheck.userId, nicheCtx?.nicheId ?? null);
    return NextResponse.json({ persona: result });
  } catch (error: unknown) {
    return handleAiRouteError(error);
  }
}


export const POST = withAiOperation('persona', handlePost);
