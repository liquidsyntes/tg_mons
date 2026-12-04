import { beforeEach, describe, expect, it, vi } from 'vitest';
import { metricsCache } from '../cache';

const db = vi.hoisted(() => ({
  nicheFindFirst: vi.fn(),
  nicheFindMany: vi.fn(),
  nicheCreate: vi.fn(),
  userFindUnique: vi.fn(),
  userUpdateMany: vi.fn(),
  dailyFindMany: vi.fn(),
  snapshotFindMany: vi.fn(),
  postGroupBy: vi.fn(),
  fraudGroupBy: vi.fn(),
  draftGroupBy: vi.fn(),
}));

vi.mock('../prisma', () => ({
  prisma: {
    userNiche: {
      findFirst: db.nicheFindFirst,
      findMany: db.nicheFindMany,
      create: db.nicheCreate,
    },
    user: {
      findUnique: db.userFindUnique,
      updateMany: db.userUpdateMany,
    },
    channelMetricDaily: { findMany: db.dailyFindMany },
    snapshot: { findMany: db.snapshotFindMany },
    post: { groupBy: db.postGroupBy },
    fraudSignal: { groupBy: db.fraudGroupBy },
    postDraft: { groupBy: db.draftGroupBy },
  },
}));

import {
  ACTIVE_NICHE_COOKIE_NAME,
  NICHE_HEADER_NAME,
  extractCandidateNicheId,
  listUserNichesWithSummary,
  normalizeNicheDescription,
  normalizeNicheName,
  resolveRequestNiche,
  resolveUserNicheContext,
} from '../user-niches';

const nicheRow = (id: number, name: string, overrides: Record<string, unknown> = {}) => ({
  id,
  userId: 7,
  name,
  description: null,
  color: 'cyan',
  defaultCpmCategory: 'general',
  sortOrder: id,
  isArchived: false,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  updatedAt: new Date('2026-12-01T10:00:00Z'),
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  metricsCache.invalidate();
  db.nicheFindFirst.mockResolvedValue(null);
  db.nicheFindMany.mockResolvedValue([]);
  db.userFindUnique.mockResolvedValue({ activeNicheId: null });
  db.dailyFindMany.mockResolvedValue([]);
  db.snapshotFindMany.mockResolvedValue([]);
  db.postGroupBy.mockResolvedValue([]);
  db.fraudGroupBy.mockResolvedValue([]);
  db.draftGroupBy.mockResolvedValue([]);
});

describe('user-niches validators & extraction', () => {
  it('validates niche names and descriptions', () => {
    expect(normalizeNicheName('  Кофе  /  Кофейни \n ')).toBe('Кофе / Кофейни');
    expect(normalizeNicheName('   ')).toBeNull();
    expect(normalizeNicheName('а'.repeat(61))).toBeNull();

    expect(normalizeNicheDescription(undefined)).toEqual({ valid: true, value: null });
    expect(normalizeNicheDescription('   ')).toEqual({ valid: true, value: null });
    expect(normalizeNicheDescription('  Сводка по кофейням  ')).toEqual({
      valid: true,
      value: 'Сводка по кофейням',
    });
    expect(normalizeNicheDescription('а'.repeat(201))).toEqual({ valid: false });
  });

  it('extracts candidate nicheId in priority order: header > query > cookie', () => {
    const withAll = new Request('http://localhost:4000/api/stats/overview?nicheId=22', {
      headers: {
        [NICHE_HEADER_NAME]: '11',
        cookie: `${ACTIVE_NICHE_COOKIE_NAME}=33`,
      },
    });
    expect(extractCandidateNicheId(withAll)).toBe(11);

    const queryAndCookie = new Request('http://localhost:4000/api/stats/overview?nicheId=22', {
      headers: { cookie: `${ACTIVE_NICHE_COOKIE_NAME}=33` },
    });
    expect(extractCandidateNicheId(queryAndCookie)).toBe(22);

    const cookieOnly = new Request('http://localhost:4000/api/stats/overview', {
      headers: { cookie: `other=1; ${ACTIVE_NICHE_COOKIE_NAME}=33` },
    });
    expect(extractCandidateNicheId(cookieOnly)).toBe(33);

    const malformed = new Request('http://localhost:4000/api/stats/overview?nicheId=-5', {
      headers: { [NICHE_HEADER_NAME]: 'abc', cookie: `${ACTIVE_NICHE_COOKIE_NAME}=0` },
    });
    expect(extractCandidateNicheId(malformed)).toBeNull();
  });
});

describe('resolveUserNicheContext & resolveRequestNiche', () => {
  it('keeps master mode global when userId is null', async () => {
    const req = new Request('http://localhost:4000/api/channels', {
      headers: { [NICHE_HEADER_NAME]: '5' },
    });
    expect(await resolveRequestNiche(req, null)).toEqual({
      userId: null,
      nicheId: null,
      niche: null,
    });
    expect(db.nicheFindFirst).not.toHaveBeenCalled();
  });

  it('resolves candidate niche first, then activeNicheId, then first non-archived niche', async () => {
    const candidate = nicheRow(5, 'Кофе / Кофейни');
    db.nicheFindFirst.mockResolvedValueOnce(candidate);

    const res1 = await resolveUserNicheContext(7, 5);
    expect(res1).toEqual({ userId: 7, nicheId: 5, niche: candidate });
    expect(db.nicheFindFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: 7, isArchived: false },
    });

    const active = nicheRow(8, 'БДСМ');
    db.nicheFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(active);
    db.userFindUnique.mockResolvedValueOnce({ activeNicheId: 8 });
    const res2 = await resolveUserNicheContext(7, 999);
    expect(res2).toEqual({ userId: 7, nicheId: 8, niche: active });

    const fallback = nicheRow(2, 'Основная ниша');
    db.nicheFindFirst.mockResolvedValueOnce(fallback);
    db.userFindUnique.mockResolvedValueOnce({ activeNicheId: null });
    const res3 = await resolveUserNicheContext(7, null);
    expect(res3).toEqual({ userId: 7, nicheId: 2, niche: fallback });
  });
});

describe('listUserNichesWithSummary', () => {
  it('aggregates channel counts, myChannel, subscribers, avgErr7d, posts24h, fraud24h and drafts per niche', async () => {
    const now = new Date('2026-12-04T12:00:00Z');
    db.nicheFindMany.mockResolvedValue([
      {
        ...nicheRow(1, 'Кофе / Кофейни', { color: 'amber', defaultCpmCategory: 'business' }),
        userChannels: [
          {
            channelId: 10,
            isActive: true,
            isMine: true,
            channel: { id: 10, title: 'Coffee Hub', username: 'coffee_hub', type: 'channel', isActive: true },
          },
          {
            channelId: 11,
            isActive: true,
            isMine: false,
            channel: { id: 11, title: 'Roasters', username: 'roasters', type: 'channel', isActive: true },
          },
          {
            channelId: 12,
            isActive: false,
            isMine: false,
            channel: { id: 12, title: 'Archived', username: null, type: 'group', isActive: true },
          },
        ],
      },
      {
        ...nicheRow(2, 'БДСМ', { color: 'violet' }),
        userChannels: [
          {
            channelId: 20,
            isActive: true,
            isMine: false,
            channel: { id: 20, title: 'Club News', username: 'clubnews', type: 'group', isActive: true },
          },
        ],
      },
    ]);

    db.dailyFindMany.mockResolvedValue([
      { channelId: 10, date: new Date('2026-12-04T00:00:00Z'), followers: 1100, err: 18.4 },
      { channelId: 10, date: new Date('2026-11-28T00:00:00Z'), followers: 1000, err: 15.0 },
      { channelId: 11, date: new Date('2026-12-04T00:00:00Z'), followers: 2500, err: 12.2 },
    ]);
    db.snapshotFindMany.mockResolvedValue([{ channelId: 20, membersCount: 800 }]);
    db.postGroupBy.mockResolvedValue([
      { channelId: 10, _count: { _all: 3 } },
      { channelId: 11, _count: { _all: 4 } },
      { channelId: 20, _count: { _all: 2 } },
    ]);
    db.fraudGroupBy.mockResolvedValue([{ channelId: 20, _count: { _all: 1 } }]);
    db.draftGroupBy.mockResolvedValue([{ nicheId: 1, _count: { _all: 5 } }]);

    const summaries = await listUserNichesWithSummary(7, now);
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toMatchObject({
      id: 1,
      name: 'Кофе / Кофейни',
      color: 'amber',
      defaultCpmCategory: 'business',
      totalChannels: 3,
      activeChannels: 2,
      totalSubscribers: 3600,
      avgErr7d: 15.3,
      posts24h: 7,
      fraudSignals24h: 0,
      activeDraftsCount: 5,
      myChannel: {
        id: 10,
        title: 'Coffee Hub',
        username: 'coffee_hub',
        currentMembers: 1100,
        delta7dPercent: 10,
      },
    });
    expect(summaries[1]).toMatchObject({
      id: 2,
      name: 'БДСМ',
      totalChannels: 1,
      activeChannels: 1,
      totalSubscribers: 800,
      avgErr7d: null,
      posts24h: 2,
      fraudSignals24h: 1,
      activeDraftsCount: 0,
      myChannel: null,
    });

    // Cached on second read
    await listUserNichesWithSummary(7, now);
    expect(db.nicheFindMany).toHaveBeenCalledTimes(1);
  });
});
