import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  postFindMany: vi.fn(),
  snapshotFindMany: vi.fn(),
  snapshotFindFirst: vi.fn(),
  findUserMyChannel: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    post: { findMany: mocks.postFindMany },
    snapshot: {
      findMany: mocks.snapshotFindMany,
      findFirst: mocks.snapshotFindFirst,
    },
  },
}));

vi.mock('@/lib/user-channels', () => ({
  findUserMyChannel: mocks.findUserMyChannel,
}));

import {
  analyzePostTextAnatomy,
  buildPostHourlyImpulse,
  buildPostLtvCurve,
  comparePostAgainstBaseline,
  loadPostsAnatomy,
  parseAnalyzePostIds,
  type PostForBaseline,
} from '../post-anatomy';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findUserMyChannel.mockResolvedValue(null);
  mocks.snapshotFindMany.mockResolvedValue([]);
  mocks.snapshotFindFirst.mockResolvedValue(null);
});

describe('parseAnalyzePostIds', () => {
  it('accepts 1..5 positive safe integers and deduplicates preserving order', () => {
    expect(parseAnalyzePostIds([10, 20, 10, 30])).toEqual([10, 20, 30]);
    expect(parseAnalyzePostIds([1, 2, 3, 4, 5])).toEqual([1, 2, 3, 4, 5]);
  });

  it('rejects empty, oversized, non-array, negative, float, and string inputs', () => {
    expect(parseAnalyzePostIds([])).toBeNull();
    expect(parseAnalyzePostIds(null)).toBeNull();
    expect(parseAnalyzePostIds('10')).toBeNull();
    expect(parseAnalyzePostIds([1, 2, 3, 4, 5, 6])).toBeNull();
    expect(parseAnalyzePostIds([0, 1])).toBeNull();
    expect(parseAnalyzePostIds([-5])).toBeNull();
    expect(parseAnalyzePostIds([1.5])).toBeNull();
    expect(parseAnalyzePostIds(['10'])).toBeNull();
  });
});

describe('analyzePostTextAnatomy', () => {
  it('handles empty / media-only text safely', () => {
    const res = analyzePostTextAnatomy('   ');
    expect(res.bucket).toBe('media_only');
    expect(res.charCount).toBe(0);
    expect(res.utf16Length).toBe(0);
    expect(res.fitsMediaCaption1024).toBe(true);
    expect(res.fitsTextMessage4096).toBe(true);
    expect(res.signals).toEqual([]);
  });

  it('measures UTF-16 length accurately around 1024/4096 with surrogate-pair emojis', () => {
    // 512 rocket emojis = 512 Unicode chars, 1024 UTF-16 code units.
    const exact1024 = '🚀'.repeat(512);
    const over1024 = `${exact1024}a`;

    const resOk = analyzePostTextAnatomy(exact1024);
    expect(resOk.charCount).toBe(512);
    expect(resOk.utf16Length).toBe(1024);
    expect(resOk.fitsMediaCaption1024).toBe(true);
    expect(resOk.fitsTextMessage4096).toBe(true);

    const resOver = analyzePostTextAnatomy(over1024);
    expect(resOver.utf16Length).toBe(1025);
    expect(resOver.fitsMediaCaption1024).toBe(false);
    expect(resOver.fitsTextMessage4096).toBe(true);

    const over4096 = 'a'.repeat(4097);
    expect(analyzePostTextAnatomy(over4096).fitsTextMessage4096).toBe(false);
  });

  it('detects all 7 structural signals', () => {
    const text = [
      'Почему 70% каналов теряют охват в 2026?',
      '',
      '- Первая причина в длинных абзацах',
      '- Вторая причина: ссылка https://t.me/demo и @partner_channel',
      '',
      'А вы замечали такое у себя? Пишите в комментариях!',
    ].join('\n');

    const res = analyzePostTextAnatomy(text);
    expect(res.paragraphsCount).toBe(3);
    expect(res.signals).toEqual([
      'question_hook',
      'numbers_hook',
      'short_lead',
      'structured_body',
      'has_links',
      'has_mentions',
      'cta_ending',
    ]);
  });
});

describe('buildPostLtvCurve & buildPostHourlyImpulse', () => {
  it('merges checkpoints, ad snapshots and rolling snapshots prioritizing checkpoint > ad > rolling', () => {
    const publishedAt = new Date('2026-11-10T10:00:00.000Z');
    const curve = buildPostLtvCurve(publishedAt, 1000, {
      snapshots: [
        { views: 300, collectedAt: new Date('2026-11-10T11:00:00.000Z') }, // 1h rolling
        { views: 700, collectedAt: new Date('2026-11-11T10:00:00.000Z') }, // 24h rolling (overridden)
      ],
      viewSnapshots: [{ hoursAfterPost: 24, viewsCount: 750 }], // overridden by checkpoint
      checkpoints: [
        { hoursAfterPost: 24, views: 800 },
        { hoursAfterPost: 48, views: 950 },
      ],
    });

    expect(curve).toEqual([
      { ageHours: 1, label: '1ч', views: 300, shareOfCurrentPercent: 30, source: 'rolling_snapshot' },
      { ageHours: 24, label: '24ч', views: 800, shareOfCurrentPercent: 80, source: 'checkpoint' },
      { ageHours: 48, label: '48ч', views: 950, shareOfCurrentPercent: 95, source: 'checkpoint' },
    ]);
  });

  it('guards against zero or null current views in LTV share calculation', () => {
    const publishedAt = new Date('2026-11-10T10:00:00.000Z');
    const curve = buildPostLtvCurve(publishedAt, 0, {
      checkpoints: [{ hoursAfterPost: 24, views: 100 }],
    });
    expect(curve[0]?.shareOfCurrentPercent).toBeNull();
  });

  it('builds 48-hour impulse series anchored to publish hour', () => {
    const publishedAt = new Date('2026-11-10T10:25:00.000Z');
    const res = buildPostHourlyImpulse(publishedAt, [
      { hourStart: new Date('2026-11-10T10:00:00.000Z'), reactionsAdded: 12, forwardsAdded: 3 },
      { hourStart: new Date('2026-11-10T13:00:00.000Z'), reactionsAdded: 8, forwardsAdded: 2 },
      { hourStart: new Date('2026-11-15T10:00:00.000Z'), reactionsAdded: 99, forwardsAdded: 99 }, // outside 48h
    ]);

    expect(res.hasData).toBe(true);
    expect(res.points).toHaveLength(48);
    expect(res.points[0]).toMatchObject({ hourOffset: 0, reactionsAdded: 12, forwardsAdded: 3 });
    expect(res.points[3]).toMatchObject({ hourOffset: 3, reactionsAdded: 8, forwardsAdded: 2 });
    expect(res.points[1]).toMatchObject({ hourOffset: 1, reactionsAdded: 0, forwardsAdded: 0 });
  });
});

describe('comparePostAgainstBaseline', () => {
  const baseDate = new Date('2026-11-20T12:00:00.000Z');
  const makePost = (id: number, views: number, forwards = 10, isAd = false): PostForBaseline => ({
    id,
    channelId: 1,
    isAd,
    publishedAt: new Date(baseDate.getTime() - id * 86_400_000),
    views,
    reactions: 50,
    comments: 5,
    forwards,
    subscribersAtPublish: 1000,
  });

  it('returns insufficient when fewer than 5 valid peers exist', () => {
    const target = makePost(100, 2000);
    const peers = [makePost(1, 1000), makePost(2, 1200), makePost(3, 900), makePost(4, 1100)];
    const res = comparePostAgainstBaseline(target, 'Тест', peers, 1000);

    expect(res.status).toBe('insufficient');
    expect(res.sampleSize).toBe(4);
    expect(res.medianViews).toBeNull();
    expect(res.viewsMultiplier).toBeNull();
    expect(res.forwardRatePer1k).toBe(5);
  });

  it('computes multipliers, deltas and percentile against matching isAd cohort', () => {
    const target = makePost(100, 2500, 50, false);
    const peers = [
      makePost(1, 800, 8, false),
      makePost(2, 1000, 10, false),
      makePost(3, 1000, 10, false),
      makePost(4, 1200, 12, false),
      makePost(5, 3000, 30, false),
      makePost(6, 50000, 500, true), // ad post must be ignored for organic target
    ];

    const res = comparePostAgainstBaseline(target, 'Тест', peers, 1000);
    expect(res.status).toBe('ready');
    expect(res.sampleSize).toBe(5);
    expect(res.medianViews).toBe(1000);
    expect(res.viewsMultiplier).toBe(2.5);
    expect(res.viewsPercentile).toBe(80);
    expect(res.forwardsMultiplier).toBe(5);
    expect(res.forwardRatePer1k).toBe(20);
    expect(res.medianForwardRatePer1k).toBe(10);
  });
});

describe('loadPostsAnatomy', () => {
  it('returns not_found when a requested post is missing or channel inactive', async () => {
    mocks.postFindMany.mockResolvedValueOnce([]);
    const res = await loadPostsAnatomy([99], 1);
    expect(res).toEqual({ status: 'not_found' });
  });

  it('returns forbidden when user lacks active UserChannel subscription', async () => {
    mocks.postFindMany.mockResolvedValueOnce([
      {
        id: 10,
        channelId: 5,
        messageId: BigInt(100),
        publishedAt: new Date('2026-11-20T10:00:00Z'),
        contentType: 'text',
        isAd: false,
        deletedAt: null,
        views: 1000,
        reactions: 20,
        reactionBreakdown: null,
        comments: 2,
        forwards: 5,
        subscribersAtPublish: 2000,
        text: 'Текст',
        channel: {
          id: 5,
          title: 'Канал 5',
          username: 'ch5',
          niche: 'tech',
          isMine: false,
          isActive: true,
          userChannels: [{ isActive: false, isMine: false, niche: 'tech' }],
        },
        image: null,
        savedByUsers: [],
        snapshots: [],
        viewSnapshots: [],
        performanceCheckpoints: [],
        engagementHours: [],
      },
    ]);

    const res = await loadPostsAnatomy([10], 1);
    expect(res).toEqual({ status: 'forbidden' });
  });

  it('preserves input postIds order and computes myChannelFit when My Channel exists', async () => {
    const postA = {
      id: 20,
      channelId: 5,
      messageId: BigInt(200),
      publishedAt: new Date('2026-11-20T10:00:00Z'),
      contentType: 'text',
      isAd: false,
      deletedAt: null,
      views: 1500,
      reactions: 30,
      reactionBreakdown: [{ emoji: '🔥', count: 20 }],
      comments: 4,
      forwards: 15,
      subscribersAtPublish: 3000,
      text: 'Почему 5 фактов работают?\n\nКороткий разбор в ленту.',
      channel: {
        id: 5,
        title: 'Канал 5',
        username: 'ch5',
        niche: 'tech',
        isMine: false,
        isActive: true,
        userChannels: [{ isActive: true, isMine: false, niche: 'tech' }],
      },
      image: null,
      savedByUsers: [{ id: 1, draftText: 'Черновик' }],
      snapshots: [],
      viewSnapshots: [],
      performanceCheckpoints: [{ hoursAfterPost: 24, views: 1200 }],
      engagementHours: [],
    };
    const postB = {
      ...postA,
      id: 10,
      messageId: BigInt(100),
      text: 'Короткий пост',
      savedByUsers: [],
    };

    mocks.postFindMany
      .mockResolvedValueOnce([postB, postA]) // DB returned out of order
      .mockResolvedValueOnce([]) // 30d peers
      .mockResolvedValueOnce([
        {
          publishedAt: new Date('2026-11-18T10:00:00Z'),
          text: 'Почему так?',
          views: 1000,
          reactions: 10,
          comments: 1,
          forwards: 2,
          subscribersAtPublish: 2000,
          contentType: 'text',
        },
        {
          publishedAt: new Date('2026-11-19T10:00:00Z'),
          text: 'Ещё один вопрос?',
          views: 1200,
          reactions: 15,
          comments: 2,
          forwards: 3,
          subscribersAtPublish: 2000,
          contentType: 'text',
        },
      ]);
    mocks.findUserMyChannel.mockResolvedValue({
      id: 9,
      title: 'Мой канал',
      lastCollectedAt: new Date('2026-11-21T10:00:00Z'),
    });

    const res = await loadPostsAnatomy([20, 10], 1, new Date('2026-11-21T12:00:00Z'));
    expect(res.status).toBe('ok');
    if (res.status === 'ok') {
      expect(res.data.posts.map((p) => p.id)).toEqual([20, 10]);
      expect(res.data.posts[0]?.savedState).toEqual({ isSaved: true, hasDraftText: true });
      expect(res.data.posts[0]?.metrics.topReactions).toEqual([{ emoji: '🔥', count: 20 }]);
      expect(res.data.myChannelGuidance?.channelId).toBe(9);
      expect(res.data.posts[0]?.myChannelFit?.matchesBestLength).toBe(true);
    }
  });

  it('scopes userChannels, savedByUsers and findUserMyChannel by nicheId when passed', async () => {
    mocks.postFindMany.mockResolvedValueOnce([]);
    await loadPostsAnatomy([10], 1, new Date('2026-11-21T12:00:00Z'), 5);
    expect(mocks.postFindMany).toHaveBeenCalledWith(expect.objectContaining({
      include: expect.objectContaining({
        channel: expect.objectContaining({
          select: expect.objectContaining({
            userChannels: expect.objectContaining({
              where: { userId: 1, nicheId: 5 },
            }),
          }),
        }),
        savedByUsers: expect.objectContaining({
          where: { userId: 1, nicheId: 5 },
        }),
      }),
    }));
  });
});
