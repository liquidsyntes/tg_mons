import { NextRequest, NextResponse } from 'next/server';
import { isSecureRequest, SESSION_MAX_AGE_SECONDS, verifyBearerToken } from '@/lib/auth';
import { bestTimeCache, metricsCache } from '@/lib/cache';
import { logger } from '@/lib/logger';
import { isValidCpmCategory } from '@/lib/pricing';
import { prisma } from '@/lib/prisma';
import {
  ACTIVE_NICHE_COOKIE_NAME,
  isNicheNameTaken,
  isValidNicheColor,
  listUserNichesWithSummary,
  normalizeNicheColor,
  normalizeNicheDescription,
  normalizeNicheName,
  parsePositiveNicheId,
} from '@/lib/user-niches';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export const dynamic = 'force-dynamic';

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;
  if (auth.userId === null) {
    return NextResponse.json(
      { error: 'Ниши доступны только для пользовательской учётной записи' },
      { status: 403 },
    );
  }

  const { id } = await context.params;
  const nicheId = parsePositiveNicheId(id);
  if (nicheId === null) {
    return NextResponse.json({ error: 'Некорректный ID ниши' }, { status: 400 });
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

  const data: {
    name?: string;
    description?: string | null;
    color?: string;
    defaultCpmCategory?: string;
    sortOrder?: number;
  } = {};

  if (body.name !== undefined) {
    const name = normalizeNicheName(body.name);
    if (!name) {
      return NextResponse.json(
        { error: 'Название ниши должно содержать от 1 до 60 символов' },
        { status: 400 },
      );
    }
    data.name = name;
  }

  if (body.description !== undefined) {
    const description = normalizeNicheDescription(body.description);
    if (!description.valid) {
      return NextResponse.json(
        { error: 'Описание ниши не должно превышать 200 символов' },
        { status: 400 },
      );
    }
    data.description = description.value;
  }

  if (body.color !== undefined) {
    if (!isValidNicheColor(body.color)) {
      return NextResponse.json({ error: 'Некорректный цвет ниши' }, { status: 400 });
    }
    data.color = body.color;
  }

  if (body.defaultCpmCategory !== undefined) {
    if (!isValidCpmCategory(body.defaultCpmCategory)) {
      return NextResponse.json({ error: 'Некорректная базовая категория CPM' }, { status: 400 });
    }
    data.defaultCpmCategory = body.defaultCpmCategory;
  }

  if (body.sortOrder !== undefined) {
    if (
      typeof body.sortOrder !== 'number' ||
      !Number.isSafeInteger(body.sortOrder) ||
      body.sortOrder < 0 ||
      body.sortOrder > 10_000
    ) {
      return NextResponse.json({ error: 'Некорректный порядок сортировки' }, { status: 400 });
    }
    data.sortOrder = body.sortOrder;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Нет полей для обновления' }, { status: 400 });
  }

  try {
    const existing = await prisma.userNiche.findFirst({
      where: { id: nicheId, userId: auth.userId, isArchived: false },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Ниша не найдена' }, { status: 404 });
    }

    if (data.name && (await isNicheNameTaken(auth.userId, data.name, nicheId))) {
      return NextResponse.json(
        { error: 'Ниша с таким названием уже существует' },
        { status: 409 },
      );
    }

    const updated = await prisma.userNiche.update({
      where: { id: nicheId },
      data,
    });

    metricsCache.invalidate();
    bestTimeCache.invalidate();

    const summaries = await listUserNichesWithSummary(auth.userId).catch(() => []);
    const niche = summaries.find((item) => item.id === nicheId) ?? {
      id: updated.id,
      name: updated.name,
      description: updated.description ?? null,
      color: normalizeNicheColor(updated.color),
      defaultCpmCategory: updated.defaultCpmCategory,
      sortOrder: updated.sortOrder,
      totalChannels: 0,
      activeChannels: 0,
      myChannel: null,
      totalSubscribers: 0,
      avgErr7d: null,
      posts24h: 0,
      fraudSignals24h: 0,
      activeDraftsCount: 0,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };

    return NextResponse.json({ niche });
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
    logger.error('PATCH /api/niches/[id] error:', { nicheId }, error);
    return NextResponse.json({ error: 'Не удалось обновить нишу' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;
  if (auth.userId === null) {
    return NextResponse.json(
      { error: 'Ниши доступны только для пользовательской учётной записи' },
      { status: 403 },
    );
  }

  const { id } = await context.params;
  const nicheId = parsePositiveNicheId(id);
  if (nicheId === null) {
    return NextResponse.json({ error: 'Некорректный ID ниши' }, { status: 400 });
  }

  try {
    const existing = await prisma.userNiche.findFirst({
      where: { id: nicheId, userId: auth.userId, isArchived: false },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Ниша не найдена' }, { status: 404 });
    }

    const userId = auth.userId;
    const cookieNicheId = parsePositiveNicheId(request.cookies.get(ACTIVE_NICHE_COOKIE_NAME)?.value);
    const { activeNicheId, refreshCookie } = await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { activeNicheId: true },
      });
      const currentActiveId = user?.activeNicheId ?? null;
      const linked = await tx.userChannel.findMany({
        where: { nicheId },
        select: { channelId: true },
      });
      const channelIds = Array.from(new Set(linked.map((row) => row.channelId)));

      await tx.userNiche.delete({
        where: { id: nicheId },
      });

      if (channelIds.length > 0) {
        const remaining = await tx.userChannel.findMany({
          where: { channelId: { in: channelIds }, isActive: true },
          select: { channelId: true },
          distinct: ['channelId'],
        });
        const stillActive = new Set(remaining.map((row) => row.channelId));
        const orphanedIds = channelIds.filter((channelId) => !stillActive.has(channelId));
        if (orphanedIds.length > 0) {
          await tx.channel.updateMany({
            where: { id: { in: orphanedIds } },
            data: { isActive: false },
          });
        }
      }

      if (currentActiveId !== null && currentActiveId !== nicheId) {
        const currentNiche = await tx.userNiche.findFirst({
          where: { id: currentActiveId, userId, isArchived: false },
          select: { id: true },
        });
        if (currentNiche) {
          return { activeNicheId: currentNiche.id, refreshCookie: cookieNicheId === nicheId };
        }
      }

      const nextNiche = await tx.userNiche.findFirst({
        where: { userId, isArchived: false },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      const nextId = nextNiche?.id ?? null;

      await tx.user.update({
        where: { id: userId },
        data: { activeNicheId: nextId },
      });

      return { activeNicheId: nextId, refreshCookie: true };
    });

    metricsCache.invalidate();
    bestTimeCache.invalidate();

    const response = NextResponse.json({
      success: true,
      activeNicheId,
    });
    if (refreshCookie) {
      response.cookies.set({
        name: ACTIVE_NICHE_COOKIE_NAME,
        value: activeNicheId === null ? '' : String(activeNicheId),
        httpOnly: true,
        secure: isSecureRequest(request),
        sameSite: 'strict',
        ...(activeNicheId === null ? { expires: new Date(0) } : { maxAge: SESSION_MAX_AGE_SECONDS }),
        path: '/',
      });
    }
    return response;
  } catch (error) {
    logger.error('DELETE /api/niches/[id] error:', { nicheId }, error);
    return NextResponse.json({ error: 'Не удалось удалить нишу' }, { status: 500 });
  }
}
