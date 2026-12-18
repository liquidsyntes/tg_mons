import { NextRequest, NextResponse } from 'next/server';
import { metricsCache } from '@/lib/cache';
import { logger } from '@/lib/logger';
import { draftContent, recordDraftVersions } from '@/lib/post-draft-versions';
import { parsePositiveIntId, postDraftInclude, serializePostDraft } from '@/lib/post-drafts';
import { prisma } from '@/lib/prisma';
import { loadDraftPublicationResults } from '@/lib/publication-results';
import { resolveRequestNiche } from '@/lib/user-niches';
import { draftContext, draftNotFound, lockDraft, parseContentPatch } from '../shared';

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export async function writeVersion(
  request: NextRequest,
  params: Promise<{ id: string }>,
  rawVersionId?: string,
): Promise<NextResponse> {
  const context = await draftContext(request, params);
  if (context instanceof NextResponse) return context;
  const { userId, draftId } = context;
  const versionId = parsePositiveIntId(rawVersionId);
  if (rawVersionId !== undefined && !versionId) {
    return NextResponse.json({ error: 'Некорректный ID версии' }, { status: 400 });
  }
  const body: unknown = await request.json().catch(() => null);
  if (!isObject(body) || typeof body.expectedRevision !== 'number' || !parsePositiveIntId(body.expectedRevision)) {
    return NextResponse.json({ error: 'Укажите редакцию черновика' }, { status: 400 });
  }
  const { expectedRevision, working = {} } = body;
  if (!isObject(working) || Object.keys(working).some(k => !['title', 'draftText', 'targetFormat', 'brief'].includes(k))) {
    return NextResponse.json({ error: 'Некорректное содержимое версии' }, { status: 400 });
  }

  try {
    const { nicheId } = await resolveRequestNiche(request, userId);
    if (nicheId === null) return draftNotFound();
    const scope = { id: draftId, userId, nicheId };
    const updated = await prisma.$transaction(async tx => {
      const existing = await lockDraft(tx, scope, expectedRevision);
      if (existing instanceof NextResponse) return existing;
      const patch = parseContentPatch(working, existing.brief);
      if (patch instanceof NextResponse) return patch;
      const before = draftContent(existing);
      const current = { ...before, ...patch };
      let next = current;
      if (versionId) {
        const version = await tx.postDraftVersion.findFirst({ where: { id: versionId, draftId } });
        if (!version) return NextResponse.json({ error: 'Версия не найдена' }, { status: 404 });
        next = draftContent(version);
      }
      await recordDraftVersions(tx, draftId, before, next, versionId ? 'restore' : 'checkpoint', current);
      return tx.postDraft.update({
        where: scope, data: { ...next, revision: { increment: 1 } },
        include: postDraftInclude(userId, nicheId),
      });
    });
    if (updated instanceof NextResponse) return updated;
    metricsCache.invalidate();
    const results = await loadDraftPublicationResults(userId, [updated], nicheId);
    return NextResponse.json({ draft: serializePostDraft(updated, results.get(draftId)) });
  } catch (error) {
    logger.error('POST draft version error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось сохранить версию' }, { status: 500 });
  }
}
