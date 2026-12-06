import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { logger } from '@/lib/logger';
import {
  isValidTransferMode,
  NicheChannelTransferError,
  parseTransferChannelIds,
  transferChannelsBetweenNiches,
} from '@/lib/niche-channel-transfer';
import {
  parsePositiveNicheId,
  resolveRequestNiche,
  resolveUserNicheContext,
} from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;

  if (auth.userId === null) {
    return NextResponse.json(
      { error: 'Перенос каналов между нишами доступен только для пользовательских аккаунтов' },
      { status: 400 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Некорректное тело запроса' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Некорректные параметры запроса' }, { status: 400 });
  }

  const record = body as Record<string, unknown>;
  const channelIds = parseTransferChannelIds(record.channelIds);
  if (!channelIds) {
    return NextResponse.json(
      { error: 'Выберите от 1 до 200 каналов для переноса или копирования' },
      { status: 400 },
    );
  }

  const targetNicheId = parsePositiveNicheId(record.targetNicheId);
  if (targetNicheId === null) {
    return NextResponse.json({ error: 'Выберите целевую нишу' }, { status: 400 });
  }

  if (!isValidTransferMode(record.mode)) {
    return NextResponse.json(
      { error: 'Некорректный режим операции (допустимо move или copy)' },
      { status: 400 },
    );
  }

  try {
    let sourceNicheId: number | null = null;
    if (record.sourceNicheId !== undefined && record.sourceNicheId !== null) {
      const explicitSourceId = parsePositiveNicheId(record.sourceNicheId);
      if (explicitSourceId === null) {
        return NextResponse.json({ error: 'Некорректный ID исходной ниши' }, { status: 400 });
      }
      const sourceCtx = await resolveUserNicheContext(auth.userId, explicitSourceId);
      if (sourceCtx.nicheId !== explicitSourceId) {
        return NextResponse.json({ error: 'Исходная ниша не найдена' }, { status: 404 });
      }
      sourceNicheId = explicitSourceId;
    } else {
      const nicheCtx = await resolveRequestNiche(request, auth.userId);
      if (nicheCtx.nicheId === null) {
        return NextResponse.json({ error: 'Сначала выберите исходную нишу' }, { status: 400 });
      }
      sourceNicheId = nicheCtx.nicheId;
    }

    const result = await transferChannelsBetweenNiches({
      userId: auth.userId,
      sourceNicheId,
      targetNicheId,
      channelIds,
      mode: record.mode,
    });

    return NextResponse.json({ result });
  } catch (error: unknown) {
    if (error instanceof NicheChannelTransferError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    logger.error('POST /api/niches/transfer-channels error:', undefined, error);
    return NextResponse.json(
      { error: 'Не удалось перенести каналы между нишами' },
      { status: 500 },
    );
  }
}
