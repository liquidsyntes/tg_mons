import type { DraftContent } from '@/lib/types';
import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/auth';
import { draftContent, initialVersion, isDraftSaveReason } from '@/lib/post-draft-versions';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { metricsCache } from '@/lib/cache';
import { loadContentPlanRecommendations } from '@/lib/metrics/content-plan-recommendations';
import { isValidContentPlanStatus } from '@/lib/metrics/content-plan';
import { performanceCoverage } from '@/lib/metrics/publication-performance';
import { loadDraftPublicationResults } from '@/lib/publication-results';
import { findUserMyChannel } from '@/lib/user-channels';
import { resolveRequestNiche } from '@/lib/user-niches';
import { loadMyChannelVoiceProfile } from '@/lib/my-channel-voice';
import {
  MAX_DRAFT_NOTE_LENGTH,
  MAX_DRAFT_TEXT_LENGTH,
  MAX_DRAFT_TITLE_LENGTH,
  parseDraftBrief,
  postDraftInclude,
  isValidTargetFormat,
  normalizeDraftVariantsInput,
  parsePlannedForDate,
  parsePositiveIntId,
  parseReferencePostIds,
  serializePostDraft,
  verifyReferencePostsAccess,
} from '@/lib/post-drafts';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;

  const days = Number(request.nextUrl.searchParams.get('coverageDays') ?? 30);
  if (![7, 30, 90].includes(days)) {
    return NextResponse.json({ error: 'Некорректный период' }, { status: 400 });
  }

  const rawStatus = request.nextUrl.searchParams.get('status');
  if (rawStatus !== null && !isValidContentPlanStatus(rawStatus)) {
    return NextResponse.json({ error: 'Некорректный статус контент-плана' }, { status: 400 });
  }

  if (auth.userId === null) {
    return NextResponse.json({
      drafts: [],
      recommendations: { slots: [], formatGuidance: null },
      coverage: performanceCoverage([], days),
      voiceProfile: null,
    });
  }

  try {
    const nicheCtx = await resolveRequestNiche(request, auth.userId);
    if (nicheCtx.nicheId === null) {
      return NextResponse.json({
        drafts: [],
        recommendations: { slots: [], formatGuidance: null },
        coverage: performanceCoverage([], days),
        voiceProfile: null,
      });
    }
    const nicheId = nicheCtx.nicheId;

    if (request.nextUrl.searchParams.get('scope') === 'studio') {
      return NextResponse.json({ userId: auth.userId, nicheId });
    }

    const drafts = await prisma.postDraft.findMany({
      where: {
        userId: auth.userId,
        nicheId,
        ...(rawStatus !== null ? { status: rawStatus } : {}),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: postDraftInclude(auth.userId, nicheId),
    });

    const now = new Date();
    const activeAccess = {
      isActive: true,
      userChannels: { some: { userId: auth.userId, nicheId, isActive: true } },
    };
    const [results, recommendations, coveragePosts, voiceProfile] = await Promise.all([
      loadDraftPublicationResults(auth.userId, drafts, nicheId),
      loadContentPlanRecommendations(auth.userId, drafts, nicheId, 'drafts'),
      prisma.post.findMany({
        where: {
          publishedAt: { gte: new Date(now.getTime() - days * 86_400_000), lte: now },
          channel: activeAccess,
          OR: [
            { draftPublications: { some: { userId: auth.userId, nicheId } } },
            { publicationPlans: { some: { userId: auth.userId, nicheId, post: { channel: activeAccess } } } },
          ],
        },
        include: { performanceCheckpoints: true, snapshots: true },
      }),
      loadMyChannelVoiceProfile(auth.userId, now, undefined, nicheId).catch((err) => {
        logger.warn('GET /api/posts/drafts voice profile load skipped:', {
          userId: auth.userId,
          error: err instanceof Error ? err.message : String(err),
        });
        return null;
      }),
    ]);

    return NextResponse.json({
      drafts: drafts.map(d => serializePostDraft(d, results.get(d.id))),
      recommendations,
      coverage: performanceCoverage(coveragePosts, days, now),
      voiceProfile,
    });
  } catch (error) {
    logger.error('GET /api/posts/drafts error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось загрузить черновики' }, { status: 500 });
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;
  if (auth.userId === null) {
    return NextResponse.json(
      { error: 'Черновики студии доступны только для пользовательской учётной записи' },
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

  const { versionReason = 'manual', copyFrom } = body;
  if (!isDraftSaveReason(versionReason)) {
    return NextResponse.json({ error: 'Некорректная причина сохранения' }, { status: 400 });
  }
  const { creationKey } = body;
  if (creationKey !== undefined && (typeof creationKey !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(creationKey))) {
    return NextResponse.json({ error: 'Некорректный ключ создания' }, { status: 400 });
  }
  let source: { draftId: number; id: number } | undefined;
  if (copyFrom !== undefined) {
    const draftId = copyFrom && typeof copyFrom === 'object' && 'draftId' in copyFrom
      ? parsePositiveIntId(copyFrom.draftId) : null;
    const id = copyFrom && typeof copyFrom === 'object' && 'versionId' in copyFrom
      ? parsePositiveIntId(copyFrom.versionId) : null;
    if (!draftId || !id || Object.keys(body).length !== 1) {
      return NextResponse.json({ error: 'Некорректный источник копии' }, { status: 400 });
    }
    source = { draftId, id };
  }

  const brief = parseDraftBrief(body.brief);
  if (!brief.valid) return NextResponse.json({ error: brief.error }, { status: 400 });

  let title: string | null = null;
  if (body.title !== undefined && body.title !== null) {
    if (typeof body.title !== 'string') {
      return NextResponse.json({ error: 'Некорректный заголовок черновика' }, { status: 400 });
    }
    const trimmed = body.title.trim();
    if (trimmed.length > MAX_DRAFT_TITLE_LENGTH) {
      return NextResponse.json(
        { error: `Заголовок не должен превышать ${MAX_DRAFT_TITLE_LENGTH} символов` },
        { status: 400 },
      );
    }
    title = trimmed.length > 0 ? trimmed : null;
  }

  let draftText = '';
  if (body.draftText !== undefined && body.draftText !== null) {
    if (typeof body.draftText !== 'string') {
      return NextResponse.json({ error: 'Некорректный текст черновика' }, { status: 400 });
    }
    if (body.draftText.length > MAX_DRAFT_TEXT_LENGTH) {
      return NextResponse.json(
        { error: `Текст черновика не должен превышать ${MAX_DRAFT_TEXT_LENGTH} символов` },
        { status: 400 },
      );
    }
    draftText = body.draftText.trim();
  }

  let status = 'idea';
  if (body.status !== undefined) {
    if (!isValidContentPlanStatus(body.status)) {
      return NextResponse.json({ error: 'Некорректный статус контент-плана' }, { status: 400 });
    }
    status = body.status;
  }

  let plannedFor: Date | null = null;
  if (body.plannedFor !== undefined) {
    const parsedDate = parsePlannedForDate(body.plannedFor);
    if (!parsedDate.valid) {
      return NextResponse.json({ error: 'Некорректная плановая дата публикации' }, { status: 400 });
    }
    plannedFor = parsedDate.value;
  }

  let note: string | null = null;
  if (body.note !== undefined && body.note !== null) {
    if (typeof body.note !== 'string') {
      return NextResponse.json({ error: 'Некорректный формат заметки' }, { status: 400 });
    }
    const trimmedNote = body.note.trim();
    if (trimmedNote.length > MAX_DRAFT_NOTE_LENGTH) {
      return NextResponse.json(
        { error: `Заметка не должна превышать ${MAX_DRAFT_NOTE_LENGTH} символов` },
        { status: 400 },
      );
    }
    note = trimmedNote.length > 0 ? trimmedNote : null;
  }

  let targetFormat: 'text' | 'media' = 'text';
  if (body.targetFormat !== undefined) {
    if (!isValidTargetFormat(body.targetFormat)) {
      return NextResponse.json({ error: 'Некорректный формат поста (text | media)' }, { status: 400 });
    }
    targetFormat = body.targetFormat;
  }

  const refParsed = parseReferencePostIds(body.referencePostIds);
  if (!refParsed.valid) {
    return NextResponse.json({ error: refParsed.error }, { status: 400 });
  }

  let variantsJson: string | null = null;
  if (body.variants !== undefined) {
    const normalizedVariants = normalizeDraftVariantsInput(body.variants);
    if (!normalizedVariants.valid) {
      return NextResponse.json({ error: 'Некорректный формат вариантов черновика' }, { status: 400 });
    }
    variantsJson = normalizedVariants.value ? JSON.stringify(normalizedVariants.value) : null;
  }

  let sourceAnalysisId: number | null = null;
  if (body.sourceAnalysisId !== undefined && body.sourceAnalysisId !== null) {
    const parsedAnalysisId = parsePositiveIntId(body.sourceAnalysisId);
    if (parsedAnalysisId === null) {
      return NextResponse.json({ error: 'Некорректный ID разбора' }, { status: 400 });
    }
    sourceAnalysisId = parsedAnalysisId;
  }

  let explicitTargetChannelId: number | null | undefined = undefined;
  if (body.targetChannelId !== undefined) {
    if (body.targetChannelId === null) {
      explicitTargetChannelId = null;
    } else {
      const parsedCh = parsePositiveIntId(body.targetChannelId);
      if (parsedCh === null) {
        return NextResponse.json({ error: 'Некорректный ID целевого канала' }, { status: 400 });
      }
      explicitTargetChannelId = parsedCh;
    }
  }

  try {
    const nicheCtx = await resolveRequestNiche(request, auth.userId);
    if (nicheCtx.nicheId === null) {
      return NextResponse.json(
        { error: 'Сначала создайте или выберите нишу' },
        { status: 400 },
      );
    }

    const { nicheId } = nicheCtx;
    const userId = auth.userId;
    if ((request.headers.has('X-Niche-Id') && request.headers.get('X-Niche-Id') !== String(nicheId)) ||
        (request.headers.has('X-Studio-User') && request.headers.get('X-Studio-User') !== String(userId))) {
      return NextResponse.json({ error: 'Изменился пользователь или ниша' }, { status: 403 });
    }
    const refAccess = await verifyReferencePostsAccess(auth.userId, refParsed.ids, nicheCtx.nicheId);
    if (!refAccess.ok) {
      return NextResponse.json({ error: refAccess.error }, { status: refAccess.status });
    }

    let targetChannelId: number | null = null;
    if (explicitTargetChannelId !== undefined) {
      if (explicitTargetChannelId !== null) {
        const sub = await prisma.userChannel.findUnique({
          where: { nicheId_channelId: { nicheId: nicheCtx.nicheId, channelId: explicitTargetChannelId } },
          select: { userId: true, isActive: true, channel: { select: { isActive: true } } },
        });
        if (!sub || sub.userId !== auth.userId || !sub.isActive || !sub.channel.isActive) {
          return NextResponse.json({ error: 'Нет доступа к целевому каналу' }, { status: 403 });
        }
      }
      targetChannelId = explicitTargetChannelId;
    } else {
      const myChannel = await findUserMyChannel(auth.userId, nicheCtx.nicheId);
      targetChannelId = myChannel?.id ?? null;
    }

    if (sourceAnalysisId !== null) {
      const analysis = await prisma.aiReport.findFirst({
        where: { id: sourceAnalysisId, type: 'post_analysis', userId: auth.userId, nicheId: nicheCtx.nicheId },
        select: { id: true },
      });
      if (!analysis) return NextResponse.json({ error: 'Разбор не найден' }, { status: 404 });
    }

    let content: DraftContent = { title, draftText, targetFormat, brief: brief.value };
    if (source) {
      const version = await prisma.postDraftVersion.findFirst({
        where: { ...source, draft: { userId: auth.userId, nicheId: nicheCtx.nicheId } },
      });
      if (!version) return NextResponse.json({ error: 'Версия не найдена' }, { status: 404 });
      content = draftContent(version);
    }
    const created = await prisma.postDraft.create({
      data: {
        userId: auth.userId,
        nicheId: nicheCtx.nicheId,
        creationKey,
        targetChannelId,
        ...content,
        versions: initialVersion(content, versionReason),
        status,
        plannedFor,
        note,
        variantsJson,
        sourceAnalysisId,
        references:
          refParsed.ids.length > 0
            ? {
                create: refParsed.ids.map((postId, position) => ({
                  postId,
                  position,
                })),
              }
            : undefined,
      },
      include: postDraftInclude(auth.userId, nicheCtx.nicheId),
    }).catch(async (error: unknown) => {
      // The unique index arbitrates concurrent retries, including nested creates.
      if (!creationKey || !(error instanceof Error) || !('code' in error) || error.code !== 'P2002') throw error;
      const existing = await prisma.postDraft.findFirst({
        where: { userId, nicheId, creationKey }, include: postDraftInclude(userId, nicheId),
      });
      if (!existing) throw error;
      return NextResponse.json({ draft: serializePostDraft(existing), replayed: true });
    });
    if (created instanceof NextResponse) return created;

    metricsCache.invalidate();
    return NextResponse.json(
      { draft: serializePostDraft(created, { state: 'unlinked' }) },
      { status: 201 },
    );
  } catch (error) {
    logger.error('POST /api/posts/drafts error:', undefined, error);
    return NextResponse.json({ error: 'Не удалось создать черновик' }, { status: 500 });
  }
}
