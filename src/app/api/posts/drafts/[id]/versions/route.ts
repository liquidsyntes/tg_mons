import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { draftContent, VERSION_LIMIT } from '@/lib/post-draft-versions';
import { prisma } from '@/lib/prisma';
import { resolveRequestNiche } from '@/lib/user-niches';
import { draftContext, draftNotFound } from '../shared';
import { writeVersion } from './write';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context): Promise<NextResponse> {
  const context = await draftContext(request, params);
  if (context instanceof NextResponse) return context;
  const { userId, draftId } = context;
  try {
    const { nicheId } = await resolveRequestNiche(request, userId);
    if (nicheId === null) return draftNotFound();
    const draft = await prisma.postDraft.findFirst({
      where: { id: draftId, userId, nicheId },
      select: { revision: true, versions: { orderBy: { number: 'desc' }, take: VERSION_LIMIT } },
    });
    if (!draft) return draftNotFound();
    return NextResponse.json({
      revision: draft.revision,
      limit: VERSION_LIMIT,
      versions: draft.versions.map(({ id, number, reason, createdAt, ...row }) => ({
        id, number, reason, createdAt, ...draftContent(row),
      })),
    });
  } catch (error) {
    logger.error('GET draft versions error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось загрузить историю' }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Context): Promise<NextResponse> {
  return writeVersion(request, params);
}
