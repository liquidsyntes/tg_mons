import { prisma } from '../prisma';
import { describeSample } from '../data-evidence';
import { resolveLastCapturedViews } from '../adReach';
import { findUserMyChannel } from '../user-channels';
import { buildContentPlanFormatGuidance } from './content-plan';
import { calculatePostER, calculatePostERR } from './engagement';
import {
  classifyPostLengthBucket,
  detectPostStructureSignals,
  POST_LENGTH_BUCKET_LABELS,
} from './post-length';
import { parseReactionBreakdown } from './reactions';
import type {
  AnalyzedPostAnatomy,
  ContentPlanFormatGuidance,
  PostAnatomyResponse,
  PostBaselineComparison,
  PostExtendedSignal,
  PostHourlyImpulsePoint,
  PostLtvPoint,
  PostTextAnatomy,
} from '../types';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const BASELINE_LOOKBACK_DAYS = 30;
const MY_CHANNEL_LOOKBACK_DAYS = 60;
const MIN_BASELINE_POSTS = 5;
const MAX_ANALYZE_POSTS = 5;

export const POST_EXTENDED_SIGNAL_LABELS: Record<PostExtendedSignal, string> = {
  question_hook: 'Вопрос в зачине',
  numbers_hook: 'Цифры и факты в зачине',
  short_lead: 'Короткий ударный лид (до 120 зн.)',
  structured_body: 'Абзацы и списки',
  has_links: 'Ссылки в тексте',
  has_mentions: 'Упоминания @каналов',
  cta_ending: 'Вопрос или призыв в финале',
};

const CTA_REGEX =
  /(?:\?|пишите|коммент|голосуйте|делитесь|подпис|сохраняй|пересылай|читайте|переходите|жми|как думаете|согласны|отмечайте)/i;

/** Validates and deduplicates 1..5 positive safe integer post IDs, preserving order. */
export function parseAnalyzePostIds(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ANALYZE_POSTS) {
    return null;
  }
  const seen = new Set<number>();
  const result: number[] = [];
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isSafeInteger(item) || item <= 0) {
      return null;
    }
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result.length >= 1 && result.length <= MAX_ANALYZE_POSTS ? result : null;
}

/** Computes structural text anatomy and Telegram length limits (1024 / 4096 UTF-16). */
export function analyzePostTextAnatomy(text: string | null | undefined): PostTextAnatomy {
  const { bucket, trimmed } = classifyPostLengthBucket(text);
  const utf16Length = trimmed.length;
  const charCount = Array.from(trimmed).length;

  if (!trimmed) {
    return {
      charCount: 0,
      utf16Length: 0,
      bucket,
      bucketLabel: POST_LENGTH_BUCKET_LABELS[bucket],
      fitsMediaCaption1024: true,
      fitsTextMessage4096: true,
      paragraphsCount: 0,
      avgParagraphLength: 0,
      signals: [],
    };
  }

  const nonEmptyLines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const rawParagraphs = trimmed
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
  const paragraphs = rawParagraphs.length > 1 ? rawParagraphs : nonEmptyLines;
  const paragraphsCount = paragraphs.length;
  const avgParagraphLength =
    paragraphsCount > 0
      ? Math.round(
          paragraphs.reduce((sum, block) => sum + Array.from(block).length, 0) / paragraphsCount,
        )
      : 0;

  const baseSignals = detectPostStructureSignals(trimmed);
  const signals = new Set<PostExtendedSignal>(baseSignals);

  const firstParagraph = nonEmptyLines[0] ?? '';
  if (firstParagraph.length > 0 && firstParagraph.length <= 120 && nonEmptyLines.length >= 2) {
    signals.add('short_lead');
  }
  if (/(?:https?:\/\/|t\.me\/)/i.test(trimmed)) {
    signals.add('has_links');
  }
  if (/(?:^|[^\w])@[a-zA-Z0-9_]{4,32}/.test(trimmed)) {
    signals.add('has_mentions');
  }
  const lastBlock = paragraphs[paragraphs.length - 1] ?? '';
  if (CTA_REGEX.test(lastBlock)) {
    signals.add('cta_ending');
  }

  const orderedSignals: PostExtendedSignal[] = (
    Object.keys(POST_EXTENDED_SIGNAL_LABELS) as PostExtendedSignal[]
  ).filter((sig) => signals.has(sig));

  return {
    charCount,
    utf16Length,
    bucket,
    bucketLabel: POST_LENGTH_BUCKET_LABELS[bucket],
    fitsMediaCaption1024: utf16Length <= 1024,
    fitsTextMessage4096: utf16Length <= 4096,
    paragraphsCount,
    avgParagraphLength,
    signals: orderedSignals,
  };
}

/** Merges LTV checkpoints, ad view snapshots and rolling post snapshots up to 72h. */
export function buildPostLtvCurve(
  publishedAt: Date,
  currentViews: number | null,
  inputs: {
    checkpoints?: ReadonlyArray<{ hoursAfterPost: number; views: number }>;
    viewSnapshots?: ReadonlyArray<{ hoursAfterPost: number; viewsCount: number }>;
    snapshots?: ReadonlyArray<{ views: number; collectedAt: Date }>;
  },
): PostLtvPoint[] {
  const byHour = new Map<
    number,
    { ageHours: number; views: number; source: PostLtvPoint['source']; priority: number }
  >();

  const put = (
    ageHours: number,
    views: number,
    source: PostLtvPoint['source'],
    priority: number,
  ) => {
    if (!Number.isInteger(ageHours) || ageHours < 0 || ageHours > 72) return;
    if (!Number.isFinite(views) || views < 0) return;
    const existing = byHour.get(ageHours);
    if (!existing || priority > existing.priority) {
      byHour.set(ageHours, { ageHours, views, source, priority });
    }
  };

  for (const snap of inputs.snapshots ?? []) {
    const ageHours = Math.round((snap.collectedAt.getTime() - publishedAt.getTime()) / HOUR_MS);
    if (ageHours >= 1 && ageHours <= 72) {
      put(ageHours, snap.views, 'rolling_snapshot', 1);
    }
  }
  for (const vs of inputs.viewSnapshots ?? []) {
    put(Math.round(vs.hoursAfterPost), vs.viewsCount, 'ad_snapshot', 2);
  }
  for (const cp of inputs.checkpoints ?? []) {
    put(Math.round(cp.hoursAfterPost), cp.views, 'checkpoint', 3);
  }

  return [...byHour.values()]
    .sort((left, right) => left.ageHours - right.ageHours)
    .map((item) => ({
      ageHours: item.ageHours,
      label: `${item.ageHours}ч`,
      views: item.views,
      shareOfCurrentPercent:
        currentViews !== null && currentViews > 0
          ? Number(((item.views / currentViews) * 100).toFixed(1))
          : null,
      source: item.source,
    }));
}

/** Builds a 48-hour impulse series (0..47h from publish hour) from PostEngagementHour rows. */
export function buildPostHourlyImpulse(
  publishedAt: Date,
  engagementHours: ReadonlyArray<{
    hourStart: Date;
    reactionsAdded: number;
    forwardsAdded: number;
  }>,
): { points: PostHourlyImpulsePoint[]; hasData: boolean } {
  const baseHourMs = Math.floor(publishedAt.getTime() / HOUR_MS) * HOUR_MS;
  const buckets = new Map<number, { reactionsAdded: number; forwardsAdded: number }>();
  let hasData = false;

  for (const row of engagementHours) {
    const offset = Math.round((row.hourStart.getTime() - baseHourMs) / HOUR_MS);
    if (offset < 0 || offset > 47) continue;
    hasData = true;
    const prev = buckets.get(offset) ?? { reactionsAdded: 0, forwardsAdded: 0 };
    buckets.set(offset, {
      reactionsAdded: prev.reactionsAdded + Math.max(0, row.reactionsAdded),
      forwardsAdded: prev.forwardsAdded + Math.max(0, row.forwardsAdded),
    });
  }

  const points: PostHourlyImpulsePoint[] = [];
  for (let hourOffset = 0; hourOffset < 48; hourOffset++) {
    const found = buckets.get(hourOffset);
    points.push({
      hourOffset,
      hourStart: new Date(baseHourMs + hourOffset * HOUR_MS).toISOString(),
      reactionsAdded: found?.reactionsAdded ?? 0,
      forwardsAdded: found?.forwardsAdded ?? 0,
    });
  }

  return { points, hasData };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export interface PostForBaseline {
  id: number;
  channelId: number;
  isAd: boolean;
  publishedAt: Date;
  views: number | null;
  reactions: number | null;
  comments: number | null;
  forwards: number | null;
  subscribersAtPublish: number | null;
}

/** Compares a post against its own channel's 30-day cohort with matching isAd flag. */
export function comparePostAgainstBaseline(
  post: PostForBaseline,
  channelTitle: string,
  channelPosts: ReadonlyArray<PostForBaseline>,
  fallbackSubscribers: number | null,
): PostBaselineComparison {
  const windowStartMs = post.publishedAt.getTime() - BASELINE_LOOKBACK_DAYS * DAY_MS;
  const peers = channelPosts.filter(
    (candidate) =>
      candidate.id !== post.id &&
      candidate.channelId === post.channelId &&
      candidate.isAd === post.isAd &&
      candidate.publishedAt.getTime() >= windowStartMs &&
      typeof candidate.views === 'number' &&
      Number.isFinite(candidate.views) &&
      candidate.views > 0,
  );

  const evidence = describeSample(
    channelTitle,
    peers.map((item) => item.publishedAt),
    MIN_BASELINE_POSTS,
  );

  const postViews =
    typeof post.views === 'number' && Number.isFinite(post.views) && post.views > 0
      ? post.views
      : null;
  const forwardRatePer1k =
    postViews !== null && typeof post.forwards === 'number' && Number.isFinite(post.forwards)
      ? roundTo((post.forwards / postViews) * 1000, 2)
      : null;
  const commentRatePer1k =
    postViews !== null && typeof post.comments === 'number' && Number.isFinite(post.comments)
      ? roundTo((post.comments / postViews) * 1000, 2)
      : null;

  if (peers.length < MIN_BASELINE_POSTS) {
    return {
      status: 'insufficient',
      sampleSize: peers.length,
      evidence,
      medianViews: null,
      viewsMultiplier: null,
      viewsPercentile: null,
      medianEr: null,
      erDelta: null,
      medianErr: null,
      errDelta: null,
      medianForwards: null,
      forwardsMultiplier: null,
      forwardRatePer1k,
      medianForwardRatePer1k: null,
      commentRatePer1k,
    };
  }

  const peerViews = peers.flatMap((item) => (item.views && item.views > 0 ? [item.views] : []));
  const medianViewsRaw = median(peerViews);
  const medianViews = medianViewsRaw !== null ? Math.round(medianViewsRaw) : null;

  const peerErs = peers.flatMap((item) => {
    const er = calculatePostER({
      ...item,
      subscribersAtPublish: item.subscribersAtPublish ?? fallbackSubscribers,
    });
    return er !== null && Number.isFinite(er) ? [er] : [];
  });
  const medianErRaw = median(peerErs);
  const medianEr = medianErRaw !== null ? roundTo(medianErRaw, 2) : null;

  const peerErrs = peers.flatMap((item) => {
    const err = calculatePostERR(item);
    return err !== null && Number.isFinite(err) ? [err] : [];
  });
  const medianErrRaw = median(peerErrs);
  const medianErr = medianErrRaw !== null ? roundTo(medianErrRaw, 2) : null;

  const peerForwards = peers.flatMap((item) =>
    typeof item.forwards === 'number' && Number.isFinite(item.forwards) && item.forwards >= 0
      ? [item.forwards]
      : [],
  );
  const medianForwardsRaw = median(peerForwards);
  const medianForwards = medianForwardsRaw !== null ? roundTo(medianForwardsRaw, 1) : null;

  const peerForwardRates = peers.flatMap((item) =>
    item.views &&
    item.views > 0 &&
    typeof item.forwards === 'number' &&
    Number.isFinite(item.forwards) &&
    item.forwards >= 0
      ? [(item.forwards / item.views) * 1000]
      : [],
  );
  const medianForwardRateRaw = median(peerForwardRates);
  const medianForwardRatePer1k =
    medianForwardRateRaw !== null ? roundTo(medianForwardRateRaw, 2) : null;

  const postEr = calculatePostER({
    ...post,
    subscribersAtPublish: post.subscribersAtPublish ?? fallbackSubscribers,
  });
  const postErr = calculatePostERR(post);

  const viewsMultiplier =
    postViews !== null && medianViews !== null && medianViews > 0
      ? roundTo(postViews / medianViews, 2)
      : null;

  const viewsPercentile =
    postViews !== null && peerViews.length > 0
      ? Math.round((peerViews.filter((v) => v <= postViews).length / peerViews.length) * 100)
      : null;

  const erDelta =
    postEr !== null && medianEr !== null ? roundTo(postEr - medianEr, 2) : null;
  const errDelta =
    postErr !== null && medianErr !== null ? roundTo(postErr - medianErr, 2) : null;
  const forwardsMultiplier =
    typeof post.forwards === 'number' &&
    Number.isFinite(post.forwards) &&
    medianForwards !== null &&
    medianForwards > 0
      ? roundTo(post.forwards / medianForwards, 2)
      : null;

  return {
    status: 'ready',
    sampleSize: peers.length,
    evidence,
    medianViews,
    viewsMultiplier,
    viewsPercentile,
    medianEr,
    erDelta,
    medianErr,
    errDelta,
    medianForwards,
    forwardsMultiplier,
    forwardRatePer1k,
    medianForwardRatePer1k,
    commentRatePer1k,
  };
}

/** Evaluates how well an analyzed post matches the user's "My Channel" format guidance. */
export function evaluateMyChannelFit(
  textAnatomy: PostTextAnatomy,
  hasMedia: boolean,
  guidance: ContentPlanFormatGuidance | null,
): AnalyzedPostAnatomy['myChannelFit'] {
  if (!guidance) return null;
  const matchesBestLength = guidance.bestLengthBucket
    ? textAnatomy.bucket === guidance.bestLengthBucket
    : null;
  const matchesBestStructure = guidance.bestStructureSignal
    ? textAnatomy.signals.includes(guidance.bestStructureSignal)
    : null;

  const parts: string[] = [];
  if (matchesBestLength === true) {
    parts.push(`длина совпадает с лучшим форматом (${guidance.recommendedRangeLabel})`);
  } else if (matchesBestLength === false) {
    parts.push(`длина отличается от ориентира вашего канала (${guidance.recommendedRangeLabel})`);
  }
  if (matchesBestStructure === true && guidance.bestStructureLabel) {
    parts.push(`есть приём «${guidance.bestStructureLabel}»`);
  } else if (matchesBestStructure === false && guidance.bestStructureLabel) {
    parts.push(`нет вашего лучшего приёма «${guidance.bestStructureLabel}»`);
  }
  if (guidance.withMediaRecommended && !hasMedia) {
    parts.push('для вашего канала лучше добавить медиа');
  }

  return {
    matchesBestLength,
    matchesBestStructure,
    note:
      parts.length > 0
        ? `Соответствие «${guidance.channelTitle}»: ${parts.join('; ')}.`
        : `Ориентир «${guidance.channelTitle}»: ${guidance.recommendedRangeLabel}.`,
  };
}

/** Loads deterministic anatomy, channel baseline comparisons, LTV and 48h impulse for 1..5 posts. */
export async function loadPostsAnatomy(
  postIds: readonly number[],
  userId: number | null,
  now: Date = new Date(),
  nicheId: number | null = null,
): Promise<
  | { status: 'ok'; data: PostAnatomyResponse }
  | { status: 'not_found' }
  | { status: 'forbidden' }
> {
  const posts = await prisma.post.findMany({
    where: { id: { in: [...postIds] } },
    include: {
      channel: {
        select: {
          id: true,
          title: true,
          username: true,
          niche: true,
          isMine: true,
          isActive: true,
          userChannels:
            userId !== null
              ? {
                  where: {
                    userId,
                    ...(nicheId !== null ? { nicheId } : {}),
                  },
                  select: { isActive: true, isMine: true, niche: true },
                }
              : false,
        },
      },
      image: { select: { postId: true } },
      savedByUsers:
        userId !== null
          ? {
              where: {
                userId,
                ...(nicheId !== null ? { nicheId } : {}),
              },
              select: { id: true, draftText: true },
            }
          : false,
      snapshots: {
        select: { views: true, collectedAt: true },
        orderBy: { collectedAt: 'asc' },
      },
      viewSnapshots: {
        select: { hoursAfterPost: true, viewsCount: true },
        orderBy: { hoursAfterPost: 'asc' },
      },
      performanceCheckpoints: {
        select: { hoursAfterPost: true, views: true },
        orderBy: { hoursAfterPost: 'asc' },
      },
      engagementHours: {
        select: { hourStart: true, reactionsAdded: true, forwardsAdded: true },
        orderBy: { hourStart: 'asc' },
      },
    },
  });

  const postById = new Map(posts.map((post) => [post.id, post]));
  for (const id of postIds) {
    const found = postById.get(id);
    if (!found || !found.channel.isActive) {
      return { status: 'not_found' };
    }
    if (userId !== null) {
      const sub = Array.isArray(found.channel.userChannels)
        ? found.channel.userChannels[0]
        : undefined;
      if (!sub || !sub.isActive) {
        return { status: 'forbidden' };
      }
    }
  }

  const orderedPosts = postIds.map((id) => postById.get(id)!);
  const channelIds = [...new Set(orderedPosts.map((post) => post.channelId))];
  const earliestPublishMs = Math.min(...orderedPosts.map((post) => post.publishedAt.getTime()));
  const peerSince = new Date(earliestPublishMs - BASELINE_LOOKBACK_DAYS * DAY_MS);

  const [peerPosts, latestSnapshots, myChannel] = await Promise.all([
    prisma.post.findMany({
      where: {
        channelId: { in: channelIds },
        publishedAt: { gte: peerSince, lte: now },
      },
      select: {
        id: true,
        channelId: true,
        isAd: true,
        publishedAt: true,
        views: true,
        reactions: true,
        comments: true,
        forwards: true,
        subscribersAtPublish: true,
      },
    }),
    typeof prisma.snapshot?.findMany === 'function'
      ? prisma.snapshot.findMany({
          where: { channelId: { in: channelIds } },
          orderBy: { collectedAt: 'desc' },
          distinct: ['channelId'],
          select: { channelId: true, membersCount: true },
        })
      : Promise.resolve([]),
    findUserMyChannel(userId, nicheId),
  ]);

  const subscribersByChannel = new Map(
    latestSnapshots.map((snap) => [snap.channelId, snap.membersCount]),
  );

  let myChannelGuidance: ContentPlanFormatGuidance | null = null;
  if (myChannel && typeof prisma.post?.findMany === 'function') {
    const mySince = new Date(now.getTime() - MY_CHANNEL_LOOKBACK_DAYS * DAY_MS);
    const [myPosts, mySnapshot] = await Promise.all([
      prisma.post.findMany({
        where: { channelId: myChannel.id, publishedAt: { gte: mySince } },
        orderBy: { publishedAt: 'desc' },
        take: 200,
        select: {
          publishedAt: true,
          text: true,
          views: true,
          reactions: true,
          comments: true,
          forwards: true,
          subscribersAtPublish: true,
          contentType: true,
        },
      }),
      typeof prisma.snapshot?.findFirst === 'function'
        ? prisma.snapshot.findFirst({
            where: { channelId: myChannel.id },
            orderBy: { collectedAt: 'desc' },
            select: { membersCount: true },
          })
        : Promise.resolve(null),
    ]);
    myChannelGuidance = buildContentPlanFormatGuidance({
      id: myChannel.id,
      title: myChannel.title,
      lastCollectedAt: myChannel.lastCollectedAt,
      posts: myPosts,
      subscribersCount: mySnapshot?.membersCount ?? null,
    });
  }

  const analyzedPosts: AnalyzedPostAnatomy[] = orderedPosts.map((post) => {
    const effectiveViews = post.views ?? (post.isAd ? resolveLastCapturedViews(post) : null);
    const fallbackSubscribers = subscribersByChannel.get(post.channelId) ?? null;
    const effectiveSubscribers = post.subscribersAtPublish ?? fallbackSubscribers;

    const sub =
      userId !== null && Array.isArray(post.channel.userChannels)
        ? post.channel.userChannels[0]
        : undefined;
    const channelIsMine = sub ? sub.isMine : post.channel.isMine;
    const channelNiche = sub?.niche || post.channel.niche;

    const baseline = comparePostAgainstBaseline(
      { ...post, views: effectiveViews },
      post.channel.title,
      peerPosts,
      fallbackSubscribers,
    );
    const textAnatomy = analyzePostTextAnatomy(post.text);
    const ltvCurve = buildPostLtvCurve(post.publishedAt, effectiveViews, {
      checkpoints: post.performanceCheckpoints,
      viewSnapshots: post.viewSnapshots,
      snapshots: post.snapshots,
    });
    const impulse = buildPostHourlyImpulse(post.publishedAt, post.engagementHours);
    const topReactions = (parseReactionBreakdown(post.reactionBreakdown) ?? []).slice(0, 3);
    const hasImage = post.image !== null;
    const hasMedia =
      hasImage || post.contentType === 'photo' || post.contentType === 'video';
    const savedRow =
      userId !== null && Array.isArray(post.savedByUsers) ? post.savedByUsers[0] : undefined;

    return {
      id: post.id,
      messageId: post.messageId.toString(),
      publishedAt: post.publishedAt.toISOString(),
      contentType: post.contentType,
      isAd: post.isAd,
      deletedAt: post.deletedAt ? post.deletedAt.toISOString() : null,
      hasImage,
      text: post.text,
      channel: {
        id: post.channel.id,
        title: post.channel.title,
        username: post.channel.username,
        niche: channelNiche,
        isMine: channelIsMine,
      },
      metrics: {
        views: effectiveViews,
        er: calculatePostER({
          views: effectiveViews,
          reactions: post.reactions,
          comments: post.comments,
          forwards: post.forwards,
          subscribersAtPublish: effectiveSubscribers,
        }),
        err: calculatePostERR({
          views: effectiveViews,
          reactions: post.reactions,
          comments: post.comments,
          forwards: post.forwards,
        }),
        reactions: post.reactions,
        topReactions,
        comments: post.comments,
        forwards: post.forwards,
      },
      baseline,
      textAnatomy,
      ltvCurve,
      hourlyImpulse: impulse.points,
      hasHourlyImpulseData: impulse.hasData,
      myChannelFit: evaluateMyChannelFit(textAnatomy, hasMedia, myChannelGuidance),
      savedState: {
        isSaved: Boolean(savedRow),
        hasDraftText: Boolean(savedRow?.draftText?.trim()),
      },
    };
  });

  return {
    status: 'ok',
    data: {
      posts: analyzedPosts,
      myChannelGuidance,
    },
  };
}
