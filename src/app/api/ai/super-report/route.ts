import { parseAiRecordId } from '@/lib/ai-operations/payload';
import { withAiOperation } from '@/lib/ai-operations/route';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyBearerToken } from '@/lib/auth';
import { callOpenRouter } from '@/lib/openrouter';
import {
  buildChannelContentSummaryPrompt,
  formatTimestampedPosts,
  handleAiRouteError,
  saveAiReport,
} from '@/lib/ai-reports';
import { resolveRequestNiche } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

async function handlePost(req: NextRequest) {
  try {
    const authCheck = await verifyBearerToken(req);
    if (!authCheck.authorized) return authCheck.response;
    const { channelId: rawChannelId }: { channelId?: unknown } = await req.json();
    const channelId = parseAiRecordId(rawChannelId);
    if (channelId === null) {
      return NextResponse.json({ error: 'channelId is required' }, { status: 400 });
    }

    const posts = await prisma.post.findMany({
      where: {
        channelId,
        text: { not: null },
      },
      orderBy: { publishedAt: 'desc' },
      take: 50,
    });

    if (posts.length === 0) {
      return NextResponse.json({ error: 'Нет текстовых постов для анализа' }, { status: 404 });
    }

    const channel = await prisma.channel.findUnique({ where: { id: channelId } });
    const contentToAnalyze = formatTimestampedPosts(posts);
    const prompt = buildChannelContentSummaryPrompt({
      channelTitle: channel?.title || 'Unknown',
      scopeDescription: `последние ${posts.length} постов`,
      contentToAnalyze,
      maxChars: 80000,
      charLimitLabel: '80 000',
    });

    const result = await callOpenRouter(prompt);
    const nicheCtx = authCheck.userId !== null ? await resolveRequestNiche(req, authCheck.userId) : null;
    await saveAiReport(channelId, 'super_report', result, authCheck.userId, nicheCtx?.nicheId ?? null);
    return NextResponse.json({ summary: result });
  } catch (error: unknown) {
    return handleAiRouteError(error);
  }
}
export const POST = withAiOperation('super-report', handlePost);
