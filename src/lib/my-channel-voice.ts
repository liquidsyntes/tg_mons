import { prisma } from './prisma';
import { findUserMyChannel } from './user-channels';
import { classifyPostLengthBucket, POST_LENGTH_BUCKET_LABELS } from './metrics/post-length';
import { calculatePostER } from './metrics/engagement';
import type { MyChannelVoiceSummary, PostLengthBucket } from './types';

const DEFAULT_WINDOW_DAYS = 60;
const MAX_SAMPLE_POSTS = 120;

const QUESTION_RE = /\?/;
const LIST_LINE_RE = /(?:^|\n)\s*(?:[-*\u2022]|\d+[.)])\s+/;
const CTA_RE = /(?:подпис|коммент|напиш|делит|репост|сохран|ставь|голос|жми|читай|ссылк|обсуд|присылай)/i;
const LINK_RE = /https?:\/\/|t\.me\/|@[a-zA-Z0-9_]{3,}/;

function stripMarkup(text: string): string {
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function share(count: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((count / total) * 1000) / 10;
}

export async function loadMyChannelVoiceProfile(
  userId?: number | null,
  now = new Date(),
  windowDays = DEFAULT_WINDOW_DAYS,
  nicheId: number | null = null,
): Promise<MyChannelVoiceSummary | null> {
  const myChannel = await findUserMyChannel(userId, nicheId);
  if (!myChannel) return null;

  const since = new Date(now.getTime() - windowDays * 86_400_000);
  const [posts, latestSnapshot] = await Promise.all([
    prisma.post.findMany({
      where: {
        channelId: myChannel.id,
        deletedAt: null,
        isAd: false,
        publishedAt: { gte: since, lte: now },
      },
      orderBy: { publishedAt: 'desc' },
      take: MAX_SAMPLE_POSTS,
      select: {
        id: true,
        publishedAt: true,
        text: true,
        views: true,
        reactions: true,
        comments: true,
        forwards: true,
        subscribersAtPublish: true,
        snapshots: {
          orderBy: { collectedAt: 'desc' },
          take: 1,
          select: { views: true },
        },
      },
    }),
    prisma.snapshot.findFirst({
      where: { channelId: myChannel.id },
      orderBy: { collectedAt: 'desc' },
      select: { membersCount: true },
    }),
  ]);

  const fallbackSubscribers = latestSnapshot?.membersCount ?? null;
  const analyzed = posts
    .map(post => {
      const rawText = (post.text ?? '').trim();
      const plainText = stripMarkup(rawText);
      const lengthChars = plainText.length;
      const lines = rawText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const openingLine = (lines[0] ?? plainText).slice(0, 140);
      const tailSlice = rawText.slice(Math.max(0, rawText.length - 240));
      const snapViews = post.snapshots[0]?.views ?? null;
      const views = post.views ?? snapViews ?? 0;
      const subscribers = post.subscribersAtPublish ?? fallbackSubscribers;
      const erPercent =
        calculatePostER({
          views,
          reactions: post.reactions,
          comments: post.comments,
          forwards: post.forwards,
          subscribersAtPublish: subscribers,
        }) ?? 0;

      return {
        id: post.id,
        publishedAt: post.publishedAt,
        rawText,
        plainText,
        lengthChars,
        bucket: classifyPostLengthBucket(plainText).bucket,
        hasQuestionOpening: QUESTION_RE.test(openingLine),
        hasListStructure: LIST_LINE_RE.test(rawText),
        hasCtaEnding: CTA_RE.test(tailSlice),
        hasLinks: LINK_RE.test(rawText),
        views,
        erPercent,
        openingLine,
      };
    })
    .filter(item => item.lengthChars > 0);

  if (analyzed.length === 0) {
    return {
      channelId: myChannel.id,
      channelTitle: myChannel.title,
      username: myChannel.username,
      sampleSize: 0,
      windowDays,
      medianLength: 0,
      optimalLengthLabel: 'Недостаточно данных',
      questionOpeningShare: 0,
      listPostShare: 0,
      ctaEndingShare: 0,
      linkShare: 0,
      topPostExamples: [],
      toneGuidelines: [
        `Канал "${myChannel.title}" пока не накопил органических текстовых постов за ${windowDays} дн. - ориентируйтесь на чистую структуру и 1 понятный тезис.`,
      ],
    };
  }

  const lengths = analyzed.map(item => item.lengthChars);
  const medianLength = median(lengths);

  const bucketStats = new Map<PostLengthBucket, { count: number; totalViews: number }>();
  for (const item of analyzed) {
    const entry = bucketStats.get(item.bucket) ?? { count: 0, totalViews: 0 };
    entry.count += 1;
    entry.totalViews += item.views;
    bucketStats.set(item.bucket, entry);
  }
  let bestBucket: PostLengthBucket = classifyPostLengthBucket('a'.repeat(Math.max(1, medianLength))).bucket;
  let bestAvgViews = -1;
  for (const [bucket, stat] of bucketStats.entries()) {
    const avgViews = stat.count > 0 ? stat.totalViews / stat.count : 0;
    if (avgViews > bestAvgViews) {
      bestAvgViews = avgViews;
      bestBucket = bucket;
    }
  }
  const optimalLengthLabel = POST_LENGTH_BUCKET_LABELS[bestBucket];

  const questionOpeningShare = share(analyzed.filter(item => item.hasQuestionOpening).length, analyzed.length);
  const listPostShare = share(analyzed.filter(item => item.hasListStructure).length, analyzed.length);
  const ctaEndingShare = share(analyzed.filter(item => item.hasCtaEnding).length, analyzed.length);
  const linkShare = share(analyzed.filter(item => item.hasLinks).length, analyzed.length);

  const topPostExamples = [...analyzed]
    .sort((a, b) => (b.views - a.views) || (b.erPercent - a.erPercent))
    .slice(0, 3)
    .map(item => ({
      postId: item.id,
      publishedAt: item.publishedAt.toISOString(),
      lengthChars: item.lengthChars,
      views: item.views,
      erPercent: Math.round(item.erPercent * 100) / 100,
      openingLine: item.openingLine,
      excerpt: item.plainText.slice(0, 220),
    }));

  const toneGuidelines: string[] = [
    `Оптимальный объем для "${myChannel.title}": ${optimalLengthLabel} (медиана последних постов ${medianLength} симв.).`,
  ];
  if (questionOpeningShare >= 25) {
    toneGuidelines.push(`Канал часто открывает посты вопросом (${questionOpeningShare}% публикаций).`);
  }
  if (listPostShare >= 30) {
    toneGuidelines.push(`Используйте списки и буллиты - они встречаются в ${listPostShare}% постов канала.`);
  }
  if (ctaEndingShare >= 25) {
    toneGuidelines.push(`Завершайте мягким призывом к действию или вопросу аудитории (встречается в ${ctaEndingShare}% постов).`);
  } else {
    toneGuidelines.push('Аудитория привыкла к сдержанной подаче без навязчивого CTA в конце.');
  }

  return {
    channelId: myChannel.id,
    channelTitle: myChannel.title,
    username: myChannel.username,
    sampleSize: analyzed.length,
    windowDays,
    medianLength,
    optimalLengthLabel,
    questionOpeningShare,
    listPostShare,
    ctaEndingShare,
    linkShare,
    topPostExamples,
    toneGuidelines,
  };
}

export function formatVoiceProfileForPrompt(voice: MyChannelVoiceSummary | null): string {
  if (!voice) {
    return 'Целевой канал ("Мой канал") не настроен. Пиши живым, ясным языком с четкой структурой и без штампов.';
  }
  const lines = [
    `Целевой канал: "${voice.channelTitle}"${voice.username ? ` (@${voice.username})` : ''}`,
    `Выборка за ${voice.windowDays} дн.: ${voice.sampleSize} орг. постов, медиана длины ${voice.medianLength} симв., лучший формат по просмотрам: ${voice.optimalLengthLabel}`,
    `Привычки подачи: вопросы в начале ${voice.questionOpeningShare}%, списки ${voice.listPostShare}%, CTA в концовке ${voice.ctaEndingShare}%, ссылки/@упоминания ${voice.linkShare}%`,
    ...voice.toneGuidelines.map(g => `- ${g}`),
  ];
  if (voice.topPostExamples.length > 0) {
    lines.push('Примеры лучших постов канала (только для понимания интонации и ритма, не копируй факты):');
    voice.topPostExamples.forEach((ex, index) => {
      lines.push(
        `${index + 1}. [${ex.views} просм., ${ex.lengthChars} симв.] "${ex.excerpt}"`,
      );
    });
  }
  return lines.join('\n');
}
