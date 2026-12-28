import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMocks = vi.hoisted(() => ({
  postCount: vi.fn(),
  postFindMany: vi.fn(),
  userChannelFindMany: vi.fn(),
  channelFindMany: vi.fn(),
  queryRaw: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    post: { count: prismaMocks.postCount, findMany: prismaMocks.postFindMany },
    userChannel: { findMany: prismaMocks.userChannelFindMany },
    channel: { findMany: prismaMocks.channelFindMany },
    $queryRaw: prismaMocks.queryRaw,
  },
}));

import { parsePostSearchParams, searchPosts } from '../posts-search';

const parse = (query: string) => parsePostSearchParams(new URLSearchParams(query));

describe('parsePostSearchParams', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps global defaults and accepts boundary values', () => {
    expect(parse('')).toMatchObject({ legacy: false, days: 30, limit: 20, offset: 0, sortBy: 'publishedAt' });
    expect(parse('days=90&limit=50&offset=100000')).toMatchObject({
      legacy: false, days: 90, limit: 50, offset: 100000,
    });
  });

  it('preserves legacy detection, date filters and old sort names', () => {
    const legacy = parse('channelId=7&sortBy=date&type=ads&dateFrom=2026-10-01&dateTo=2026-10-31&minViews=0&maxViews=100');
    expect(legacy).toMatchObject({
      legacy: true, channelId: 7, days: null, limit: 15, sortBy: 'publishedAt', type: 'ads',
      minViews: 0, maxViews: 100,
    });
    expect(legacy?.dateFrom?.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(legacy?.dateTo?.toISOString()).toBe('2026-10-31T23:59:59.999Z');
    expect(parse('channelId=7&sortBy=views_desc&onlyViral=true')).toMatchObject({
      legacy: true, sortBy: 'views', onlyViral: true,
    });
    expect(parse('channelId=7&sortBy=er')).toMatchObject({ legacy: false, days: 30, sortBy: 'er' });
  });

  it.each(['UTC', 'Europe/Moscow', 'America/New_York'])('includes the entire UTC date in %s', tz => {
    vi.stubEnv('TZ', tz);
    const params = parse('channelId=1&dateFrom=2026-12-10&dateTo=2026-12-10');
    expect(params?.dateFrom?.toISOString()).toBe('2026-12-10T00:00:00.000Z');
    expect(params?.dateTo?.toISOString()).toBe('2026-12-10T23:59:59.999Z');
  });

  it('normalizes the advertiser and trims search text', () => {
    expect(parse('advertiser=%40BrAnD&q=%20test%20&onlyAds=false&onlySaved=true')).toMatchObject({
      advertiser: 'brand', q: 'test', onlyAds: false, onlySaved: true,
    });
  });

  it('parses includeCreatives and creativesSortBy flags', () => {
    expect(parse('onlyAds=true&includeCreatives=true&creativesSortBy=avgErr')).toMatchObject({
      onlyAds: true, includeCreatives: true, creativesSortBy: 'avgErr',
    });
    expect(parse('onlyAds=true&includeCreatives=1&creativesSortBy=totalViews')).toMatchObject({
      onlyAds: true, includeCreatives: true, creativesSortBy: 'totalViews',
    });
  });

  it.each([
    'channelId=0', 'channelId=1.5', 'channelId=9007199254740992',
    `q=${'x'.repeat(201)}`, `niche=${'x'.repeat(65)}`, `tag=${'x'.repeat(31)}`,
    'onlyAds=yes', 'onlyViral=1', 'onlySaved=TRUE', 'advertiser=abc', 'advertiser=%40bad!',
    'includeCreatives=yes', 'creativesSortBy=invalid',
    'days=3', 'limit=0', 'limit=51', 'offset=-1', 'offset=100001',
    'channelId=7&dateFrom=2026-02-30', 'channelId=7&dateFrom=2026-11-02&dateTo=2026-11-01',
    'channelId=7&minViews=-1', 'channelId=7&minViews=10&maxViews=9',
    'channelId=7&type=unknown', 'sortBy=unknown',
    'channelId=7&onlyAds=true&type=partners',
  ])('rejects invalid or incompatible input: %s', query => {
    expect(parse(query)).toBeNull();
  });
});

describe('searchPosts onlyViral candidate query', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMocks.postCount.mockResolvedValue(0);
    prismaMocks.postFindMany.mockResolvedValue([]);
    prismaMocks.userChannelFindMany.mockResolvedValue([]);
    prismaMocks.channelFindMany.mockResolvedValue([]);
    prismaMocks.queryRaw.mockResolvedValue([]);
  });

  it('caps and orders legacy onlyViral candidates by publishedAt desc, id desc', async () => {
    const params = parse('channelId=7&onlyViral=true');
    expect(params).not.toBeNull();

    const result = await searchPosts(params!, 3, 1);

    expect(result).toMatchObject({ posts: [], total: 0, absoluteTotal: 0 });
    expect(prismaMocks.postFindMany).toHaveBeenCalledTimes(1);
    expect(prismaMocks.postFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ channelId: 7 }),
      select: expect.objectContaining({ id: true, channelId: true, publishedAt: true }),
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: 5000,
    }));
  });

  it('caps and orders global onlyViral candidates before classifying and sorting by views', async () => {
    const normal = Array.from({ length: 5 }, (_, index) => ({
      id: index + 2,
      channelId: 7,
      publishedAt: new Date('2026-10-23T10:00:00Z'),
      views: 100,
      reactions: 3,
      comments: 0,
      forwards: 2,
      subscribersAtPublish: 5000,
    }));
    const outlierLow = {
      id: 20,
      channelId: 7,
      publishedAt: new Date('2026-10-23T11:00:00Z'),
      views: 250,
      reactions: 3,
      comments: 0,
      forwards: 12,
      subscribersAtPublish: 5000,
    };
    const outlierHigh = {
      id: 21,
      channelId: 7,
      publishedAt: new Date('2026-10-23T09:00:00Z'),
      views: 400,
      reactions: 3,
      comments: 0,
      forwards: 12,
      subscribersAtPublish: 5000,
    };
    const fullPost = (id: number, views: number, publishedAt: Date) => ({
      id,
      channelId: 7,
      messageId: BigInt(id),
      groupedId: null,
      publishedAt,
      text: 'Виральный пост',
      isAd: false,
      views,
      reactions: 3,
      comments: 0,
      forwards: 12,
      subscribersAtPublish: 5000,
      channel: { id: 7, title: 'Технологии', username: 'tech', niche: 'tech', userChannels: [{ niche: 'tech' }] },
      image: null,
      mentions: [],
      savedByUsers: [],
      viewSnapshots: [],
    });

    prismaMocks.postFindMany
      .mockResolvedValueOnce([...normal, outlierLow, outlierHigh])
      .mockResolvedValueOnce(normal)
      .mockResolvedValueOnce([
        fullPost(20, 250, outlierLow.publishedAt),
        fullPost(21, 400, outlierHigh.publishedAt),
      ]);

    const params = parse('days=30&onlyViral=true&sortBy=views');
    expect(params).not.toBeNull();

    const result = await searchPosts(params!, 3, 1);

    expect(prismaMocks.postFindMany.mock.calls[0][0]).toMatchObject({
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: 5000,
    });
    expect(result.total).toBe(2);
    expect(result.posts.map(post => post.id)).toEqual([21, 20]);
  });
});
