import { NextRequest, NextResponse } from 'next/server';
import { isSecureRequest, SESSION_MAX_AGE_SECONDS, verifyBearerToken } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import {
  ACTIVE_NICHE_COOKIE_NAME,
  parsePositiveNicheId,
} from '@/lib/user-niches';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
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
    const niche = await prisma.userNiche.findFirst({
      where: { id: nicheId, userId: auth.userId, isArchived: false },
    });
    if (!niche) {
      return NextResponse.json({ error: 'Ниша не найдена' }, { status: 404 });
    }

    await prisma.user.update({
      where: { id: auth.userId },
      data: { activeNicheId: niche.id },
    });

    const response = NextResponse.json({
      success: true,
      activeNicheId: niche.id,
      niche: {
        id: niche.id,
        name: niche.name,
        description: niche.description,
        color: niche.color,
        defaultCpmCategory: niche.defaultCpmCategory,
      },
    });
    response.cookies.set({
      name: ACTIVE_NICHE_COOKIE_NAME,
      value: String(niche.id),
      httpOnly: true,
      secure: isSecureRequest(request),
      sameSite: 'strict',
      maxAge: SESSION_MAX_AGE_SECONDS,
      path: '/',
    });
    return response;
  } catch (error) {
    logger.error('POST /api/niches/[id]/activate error:', { nicheId }, error);
    return NextResponse.json({ error: 'Не удалось переключить нишу' }, { status: 500 });
  }
}
