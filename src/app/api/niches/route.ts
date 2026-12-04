import { NextRequest, NextResponse } from 'next/server';
import { isSecureRequest, SESSION_MAX_AGE_SECONDS, verifyBearerToken } from '@/lib/auth';
import { bestTimeCache, metricsCache } from '@/lib/cache';
import { logger } from '@/lib/logger';
import { isValidCpmCategory } from '@/lib/pricing';
import { prisma } from '@/lib/prisma';
import type { UserNicheSummary } from '@/lib/types';
import {
  ACTIVE_NICHE_COOKIE_NAME,
  isNicheNameTaken,
  isValidNicheColor,
  listUserNichesWithSummary,
  normalizeNicheColor,
  normalizeNicheDescription,
  normalizeNicheName,
  resolveRequestNiche,
} from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;

  if (auth.userId === null) {
    return NextResponse.json({
      niches: [],
      activeNicheId: null,
      isMasterMode: true,
    });
  }

  try {
    const [niches, resolved] = await Promise.all([
      listUserNichesWithSummary(auth.userId),
      resolveRequestNiche(request, auth.userId),
    ]);
    return NextResponse.json({
      niches,
      activeNicheId: resolved.nicheId,
      isMasterMode: false,
    });
  } catch (error) {
    logger.error('GET /api/niches error:', { userId: auth.userId }, error);
    return NextResponse.json({ error: 'Не удалось загрузить список ниш' }, { status: 500 });
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;
  if (auth.userId === null) {
    return NextResponse.json(
      { error: 'Ниши доступны только для пользовательской учётной записи' },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Некорректное тело запроса' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 });
  }

  const name = normalizeNicheName(body.name);
  if (!name) {
    return NextResponse.json(
      { error: 'Название ниши обязательно (от 1 до 60 символов)' },
      { status: 400 },
    );
  }

  const description = normalizeNicheDescription(body.description);
  if (!description.valid) {
    return NextResponse.json(
      { error: 'Описание ниши не должно превышать 200 символов' },
      { status: 400 },
    );
  }

  let color = 'cyan';
  if (body.color !== undefined) {
    if (!isValidNicheColor(body.color)) {
      return NextResponse.json({ error: 'Некорректный цвет ниши' }, { status: 400 });
    }
    color = body.color;
  }

  let defaultCpmCategory = 'general';
  if (body.defaultCpmCategory !== undefined) {
    if (!isValidCpmCategory(body.defaultCpmCategory)) {
      return NextResponse.json({ error: 'Некорректная базовая категория CPM' }, { status: 400 });
    }
    defaultCpmCategory = body.defaultCpmCategory;
  }

  try {
    if (await isNicheNameTaken(auth.userId, name)) {
      return NextResponse.json(
        { error: 'Ниша с таким названием уже существует' },
        { status: 409 },
      );
    }

    const userId = auth.userId;
    const created = await prisma.$transaction(async (tx) => {
      const existingCount = await tx.userNiche.count({
        where: { userId, isArchived: false },
      });
      const row = await tx.userNiche.create({
        data: {
          userId,
          name,
          description: description.value,
          color,
          defaultCpmCategory,
          sortOrder: existingCount,
        },
      });
      await tx.user.update({
        where: { id: userId },
        data: { activeNicheId: row.id },
      });
      return row;
    });

    metricsCache.invalidate();
    bestTimeCache.invalidate();

    const nicheSummary: UserNicheSummary = {
      id: created.id,
      name: created.name,
      description: created.description ?? null,
      color: normalizeNicheColor(created.color),
      defaultCpmCategory: created.defaultCpmCategory,
      sortOrder: created.sortOrder,
      totalChannels: 0,
      activeChannels: 0,
      myChannel: null,
      totalSubscribers: 0,
      avgErr7d: null,
      posts24h: 0,
      fraudSignals24h: 0,
      activeDraftsCount: 0,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };

    const response = NextResponse.json(
      { niche: nicheSummary, activeNicheId: created.id },
      { status: 201 },
    );
    response.cookies.set({
      name: ACTIVE_NICHE_COOKIE_NAME,
      value: String(created.id),
      httpOnly: true,
      secure: isSecureRequest(request),
      sameSite: 'strict',
      maxAge: SESSION_MAX_AGE_SECONDS,
      path: '/',
    });
    return response;
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    ) {
      return NextResponse.json(
        { error: 'Ниша с таким названием уже существует' },
        { status: 409 },
      );
    }
    logger.error('POST /api/niches error:', { userId: auth.userId }, error);
    return NextResponse.json({ error: 'Не удалось создать нишу' }, { status: 500 });
  }
}
