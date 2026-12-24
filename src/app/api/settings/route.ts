import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { verifyBearerToken } from '@/lib/auth';
import {
  AI_TOKEN_PREFIX, DEFAULT_AI_MODEL, decryptAiToken, encryptAiToken, invalidateAiConfigCache, maskAiToken,
} from '@/lib/ai-config';

export const dynamic = 'force-dynamic';

type StoredSettings = NonNullable<Awaited<ReturnType<typeof prisma.systemSetting.findUnique>>>;

function publicSettings(settings: StoredSettings) {
  const savedToken = decryptAiToken(settings.aiToken)?.trim();
  const effectiveToken = savedToken || process.env.OPENROUTER_API_KEY?.trim() || null;
  return {
    id: settings.id,
    aiProvider: settings.aiProvider,
    aiModel: settings.aiModel.trim() || DEFAULT_AI_MODEL,
    digestEnabled: settings.digestEnabled,
    digestHour: settings.digestHour,
    lastDigestAt: settings.lastDigestAt,
    updatedAt: settings.updatedAt,
    hasToken: Boolean(effectiveToken),
    tokenPreview: maskAiToken(effectiveToken),
    tokenSource: savedToken ? 'saved' : effectiveToken ? 'environment' : null,
  };
}

export async function GET(req: NextRequest) {
  const auth = await verifyBearerToken(req);
  if (!auth.authorized) return auth.response;
  try {
    const settings = await prisma.systemSetting.findUnique({ where: { id: 'global' } })
      ?? await prisma.systemSetting.create({ data: { id: 'global', aiModel: DEFAULT_AI_MODEL } });
    const view = publicSettings(settings);
    if (auth.role === 'ADMIN') return NextResponse.json({ settings: view });

    const { aiProvider, aiModel, hasToken } = view;
    return NextResponse.json({ settings: { aiProvider, aiModel, hasToken } });
  } catch {
    logger.error('GET /api/settings failed');
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await verifyBearerToken(req);
  if (!auth.authorized) return auth.response;
  if (auth.role === 'USER') {
    return NextResponse.json(
      { error: 'Изменение глобальных настроек доступно только администратору' },
      { status: 403 },
    );
  }
  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Некорректные настройки' }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    if ((input.aiProvider !== undefined && input.aiProvider !== 'openrouter') ||
        (input.aiModel !== undefined && typeof input.aiModel !== 'string') ||
        (input.aiToken !== undefined && typeof input.aiToken !== 'string') ||
        (input.clearToken !== undefined && typeof input.clearToken !== 'boolean') ||
        (input.clearToken === true && typeof input.aiToken === 'string' && input.aiToken.trim() !== '') ||
        (input.digestEnabled !== undefined && typeof input.digestEnabled !== 'boolean')) {
      return NextResponse.json({ error: 'Некорректные настройки' }, { status: 400 });
    }
    if (input.digestHour !== undefined &&
        (typeof input.digestHour !== 'number' || !Number.isInteger(input.digestHour) ||
          input.digestHour < 0 || input.digestHour > 23)) {
      return NextResponse.json({ error: 'Час отправки дайджеста должен быть целым числом от 0 до 23 (UTC)' }, { status: 400 });
    }

    const aiModel = typeof input.aiModel === 'string' ? input.aiModel.trim() || DEFAULT_AI_MODEL : undefined;
    const suppliedToken = typeof input.aiToken === 'string' ? input.aiToken.trim() : '';
    const newToken = suppliedToken && suppliedToken !== '***' && !/^([a-z0-9-]+)?\.\.\.[^\s]*$/i.test(suppliedToken)
      ? suppliedToken : undefined;
    const digestUpdate = {
      ...(typeof input.digestEnabled === 'boolean' ? { digestEnabled: input.digestEnabled } : {}),
      ...(typeof input.digestHour === 'number' ? { digestHour: input.digestHour } : {}),
    };
    const settings = await prisma.$transaction(async tx => {
      let aiToken = input.clearToken === true ? null : newToken ? encryptAiToken(newToken) : undefined;
      if (aiToken === undefined) {
        // Keep a concurrent replacement or clear from racing the legacy upgrade.
        const [current] = await tx.$queryRaw<{ aiToken: string | null }[]>`
          SELECT "ai_token" AS "aiToken" FROM "system_settings" WHERE "id" = 'global' FOR UPDATE
        `;
        const stored = current?.aiToken;
        if (stored?.trim() && !stored.startsWith(AI_TOKEN_PREFIX)) aiToken = encryptAiToken(stored.trim());
      }
      return tx.systemSetting.upsert({
        where: { id: 'global' },
        update: { ...(aiModel !== undefined ? { aiModel } : {}), ...(aiToken !== undefined ? { aiToken } : {}), ...digestUpdate },
        create: { id: 'global', aiProvider: 'openrouter', aiModel: aiModel ?? DEFAULT_AI_MODEL,
          aiToken: aiToken ?? null, ...digestUpdate },
      });
    });
    invalidateAiConfigCache();
    return NextResponse.json({ success: true, settings: publicSettings(settings) });
  } catch {
    logger.error('POST /api/settings failed');
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
