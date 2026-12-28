import { NextRequest, NextResponse } from 'next/server';
import { parsePositiveIntId } from '@/lib/post-drafts';
import { executeDraftPreview, requireDraftPreviewUserId } from '../../preview/shared';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const userId = await requireDraftPreviewUserId(request);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;
  const draftId = parsePositiveIntId(id);
  if (draftId === null) {
    return NextResponse.json({ error: 'Некорректный ID черновика' }, { status: 400 });
  }

  return executeDraftPreview(
    request,
    userId,
    { draftId },
    'POST /api/posts/drafts/[id]/preview',
  );
}
