import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { saveAiReport } from '@/lib/ai-reports';
import { resolveRequestNiche } from '@/lib/user-niches';
import type { PostAnalysisSavedPayload } from '@/lib/types';

export const dynamic = 'force-dynamic';

const OPERATION_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

function isValidSavedPayload(value: unknown): value is PostAnalysisSavedPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (!record.analysis || typeof record.analysis !== 'object' || Array.isArray(record.analysis)) {
    return false;
  }
  if (!record.meta || typeof record.meta !== 'object' || Array.isArray(record.meta)) {
    return false;
  }
  const meta = record.meta as Record<string, unknown>;
  return (
    Array.isArray(meta.postIds) &&
    Array.isArray(meta.channelIds) &&
    Array.isArray(meta.channelTitles) &&
    typeof meta.generatedAt === 'string'
  );
}

function readOperationIdFromReport(content: string): string | null {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const meta = (parsed as { meta?: unknown }).meta;
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
    const opId = (meta as { operationId?: unknown }).operationId;
    return typeof opId === 'string' ? opId : null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(req);
  if (!auth.authorized) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Некорректное тело запроса' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Некорректные параметры запроса' }, { status: 400 });
  }

  const rawOperationId = (body as Record<string, unknown>).operationId;
  const operationId = typeof rawOperationId === 'string' ? rawOperationId.trim() : '';
  if (!OPERATION_ID_PATTERN.test(operationId)) {
    return NextResponse.json({ error: 'Некорректный идентификатор операции AI' }, { status: 400 });
  }

  try {
    const operation = await prisma.aiOperation.findUnique({
      where: { id: operationId },
      select: {
        id: true,
        userId: true,
        kind: true,
        status: true,
        response: true,
      },
    });

    if (!operation || operation.kind !== 'post-analysis' || operation.status !== 'SUCCEEDED') {
      return NextResponse.json({ error: 'Завершённый AI-разбор не найден' }, { status: 404 });
    }

    if (auth.userId !== null) {
      if (operation.userId !== auth.userId) {
        return NextResponse.json({ error: 'Нет доступа к этому разбору' }, { status: 403 });
      }
    } else if (operation.userId !== null) {
      return NextResponse.json({ error: 'Нет доступа к этому разбору' }, { status: 403 });
    }

    if (!isValidSavedPayload(operation.response)) {
      return NextResponse.json({ error: 'Результат AI-разбора повреждён' }, { status: 422 });
    }

    const nicheCtx = auth.userId !== null ? await resolveRequestNiche(req, auth.userId) : null;
    const nicheId = nicheCtx?.nicheId ?? null;

    const recentReports = await prisma.aiReport.findMany({
      where: {
        type: 'post_analysis',
        userId: auth.userId,
        ...(nicheId !== null ? { nicheId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, content: true },
    });

    const existing = recentReports.find(
      (report) => readOperationIdFromReport(report.content) === operationId,
    );
    if (existing) {
      return NextResponse.json({ reportId: existing.id, alreadySaved: true });
    }

    const uniqueChannelIds = [
      ...new Set(
        operation.response.meta.channelIds.filter(
          (id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0,
        ),
      ),
    ];
    const channelId = uniqueChannelIds.length === 1 ? uniqueChannelIds[0] : null;

    const payloadToSave: PostAnalysisSavedPayload = {
      analysis: operation.response.analysis,
      meta: {
        ...operation.response.meta,
        operationId,
      },
    };

    const reportId = await saveAiReport(
      channelId,
      'post_analysis',
      JSON.stringify(payloadToSave),
      auth.userId,
      nicheId,
    );

    if (reportId === null) {
      return NextResponse.json({ error: 'Не удалось сохранить отчёт в архив' }, { status: 500 });
    }

    return NextResponse.json({ reportId, alreadySaved: false });
  } catch (error) {
    logger.error('POST /api/reports/post-analysis error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось сохранить отчёт' }, { status: 500 });
  }
}
