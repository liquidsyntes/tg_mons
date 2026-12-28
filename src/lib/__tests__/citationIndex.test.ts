import { describe, it, expect, vi, beforeEach } from 'vitest';
import { calculateCitationIndex } from '../citations/calculate';
import { getUsernameVariants } from '../citations/normalization';
import {
  getCitationIndexForChannel,
  getCitationIndicesForChannels,
  getUsernameVariants as reexportedGetUsernameVariants,
} from '../citations/queries';
import { calculateCitationIndex as metricsCalculateCitationIndex } from '../metrics';

const mockPrisma = vi.hoisted(() => ({
  mention: {
    groupBy: vi.fn(),
    findMany: vi.fn(),
  },
  snapshot: {
    findMany: vi.fn(),
  },
  post: {
    findMany: vi.fn(),
  },
}));

vi.mock('../prisma', () => ({
  prisma: mockPrisma,
}));

describe('calculateCitationIndex', () => {
  const fixedNow = new Date('2026-09-13T12:00:00Z');

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('logarithmic weighting', () => {
    it('correctly weights citations logarithmically for a single citing channel', () => {
      // 1 mention from a channel with 1,000 subscribers: log10(1000) = 3
      const result1k = calculateCitationIndex({
        mentions: [{ mentions: 1, citing_subscribers: 1000 }],
      });
      expect(result1k).toBe(3);

      // 1 mention from a channel with 10,000 subscribers: log10(10000) = 4
      const result10k = calculateCitationIndex({
        mentions: [{ mentions: 1, citing_subscribers: 10000 }],
      });
      expect(result10k).toBe(4);

      // 2 mentions from a channel with 100,000 subscribers: 2 * log10(100000) = 2 * 5 = 10
      const result100k = calculateCitationIndex({
        mentions: [{ mentions: 2, citing_subscribers: 100000 }],
      });
      expect(result100k).toBe(10);
    });

    it('correctly sums multiple citing channels with logarithmic weights', () => {
      // Channel A: 3 mentions * log10(1,000) = 3 * 3 = 9
      // Channel B: 2 mentions * log10(10,000) = 2 * 4 = 8
      // Channel C: 1 mention * log10(1,000,000) = 1 * 6 = 6
      // Total = 9 + 8 + 6 = 23
      const channel = {
        mentions: [
          { mentions: 3, citing_subscribers: 1000 },
          { mentions: 2, citing_subscribers: 10000 },
          { mentions: 1, citing_subscribers: 1000000 },
        ],
      };

      const score = calculateCitationIndex(channel);
      expect(score).toBe(23);
    });

    it('demonstrates sub-linear (logarithmic) growth compared to linear subscriber count', () => {
      // 10 subs -> log10(10) = 1
      // 100,000 subs -> log10(100000) = 5
      // Linear ratio is 10,000x, but citation weight ratio is only 5x
      const smallChannel = calculateCitationIndex([{ citing_subscribers: 10 }]);
      const largeChannel = calculateCitationIndex([{ citing_subscribers: 100000 }]);

      expect(smallChannel).toBe(1);
      expect(largeChannel).toBe(5);
      expect(largeChannel / smallChannel).toBe(5);
    });

    it('is also exported from src/lib/metrics', () => {
      const score = metricsCalculateCitationIndex([{ mentions: 1, citing_subscribers: 10000 }]);
      expect(score).toBe(4);
    });
  });

  describe('edge cases and resilience', () => {
    it('returns 0 for empty mentions array without crashing', () => {
      expect(calculateCitationIndex([])).toBe(0);
      expect(calculateCitationIndex({ mentions: [] })).toBe(0);
    });

    it('returns 0 for 0 mentions without crashing', () => {
      expect(calculateCitationIndex({ mentions: 0 })).toBe(0);
      expect(calculateCitationIndex({ mentions: [{ mentions: 0, citing_subscribers: 10000 }] })).toBe(0);
    });

    it('returns 0 for null or undefined channel without crashing', () => {
      expect(calculateCitationIndex(null)).toBe(0);
      expect(calculateCitationIndex(undefined)).toBe(0);
      expect(calculateCitationIndex({})).toBe(0);
    });

    it('handles citing_subscribers <= 1 gracefully without negative numbers or -Infinity', () => {
      // 0 subscribers -> weight 0
      expect(calculateCitationIndex([{ mentions: 5, citing_subscribers: 0 }])).toBe(0);
      // 1 subscriber -> log10(1) = 0
      expect(calculateCitationIndex([{ mentions: 5, citing_subscribers: 1 }])).toBe(0);
      // negative subscribers -> weight 0
      expect(calculateCitationIndex([{ mentions: 5, citing_subscribers: -500 }])).toBe(0);
    });

    it('supports alternative property names (count, citingSubscribers, subscribers, membersCount, currentMembers)', () => {
      const res1 = calculateCitationIndex([{ count: 2, citingSubscribers: 1000 }]);
      expect(res1).toBe(6);

      const res2 = calculateCitationIndex([{ mentions: 3, subscribers: 10000 }]);
      expect(res2).toBe(12);

      const res3 = calculateCitationIndex([
        { count: 1, sourceChannel: { currentMembers: 1000 } },
      ]);
      expect(res3).toBe(3);

      const res4 = calculateCitationIndex([
        { count: 1, sourceChannel: { membersCount: 100000 } },
      ]);
      expect(res4).toBe(5);

      const res5 = calculateCitationIndex([{ count: 3, membersCount: 1000 }]);
      expect(res5).toBe(9);

      const res6 = calculateCitationIndex([{ count: 2, currentMembers: 10000 }]);
      expect(res6).toBe(8);
    });

    it('supports numeric strings and BigInt for subscriber counts and mentions count', () => {
      const stringSubs = calculateCitationIndex([{ mentions: '2', subscribers: '1000' }]);
      expect(stringSubs).toBe(6);

      const bigIntSubs = calculateCitationIndex([{ count: 2n, subscribers: 10000n }]);
      expect(bigIntSubs).toBe(8);
    });

    it('filters out mentions older than 30 days based on date, createdAt, publishedAt, or timestamp', () => {
      const channel = {
        mentions: [
          // 10 days ago (within 30 days): 1 mention * log10(1000) = 3
          {
            mentions: 1,
            citing_subscribers: 1000,
            date: new Date('2026-09-03T12:00:00Z'),
          },
          // 40 days ago (older than 30 days): should be excluded
          {
            mentions: 1,
            citing_subscribers: 100000,
            date: new Date('2026-08-04T12:00:00Z'),
          },
          // 45 days ago with timestamp: should be excluded
          {
            mentions: 1,
            citing_subscribers: 10000,
            timestamp: new Date('2026-07-30T12:00:00Z'),
          },
        ],
      };

      const score = calculateCitationIndex(channel, fixedNow);
      expect(score).toBe(3);
    });

    it('includes mentions when no date is specified (defaulting to current period)', () => {
      const channel = {
        mentions: [
          { mentions: 2, citing_subscribers: 1000 },
        ],
      };
      expect(calculateCitationIndex(channel, fixedNow)).toBe(6);
    });

    it('handles a single mention object passed directly instead of an array or wrapper', () => {
      expect(calculateCitationIndex({ mentions: 1, citing_subscribers: 1000 })).toBe(3);
      expect(calculateCitationIndex({ count: 2, citingSubscribers: 10000 })).toBe(8);
      expect(calculateCitationIndex({ citing_subscribers: 100000 })).toBe(5);
      expect(calculateCitationIndex({ count: 1, sourceChannel: { membersCount: 1000 } })).toBe(3);
      expect(calculateCitationIndex({ mentions: 5, membersCount: 10000 })).toBe(20);
      expect(calculateCitationIndex({ count: 2, currentMembers: 1000 })).toBe(6);
    });

    it('supports direct numbers and bigints representing referring subscribers', () => {
      expect(calculateCitationIndex(1000)).toBe(3);
      expect(calculateCitationIndex(10000n)).toBe(4);
      expect(calculateCitationIndex(0)).toBe(0);
    });

    it('excludes self-citations when channel id is specified', () => {
      const channel = {
        id: 10,
        mentions: [
          { sourceChannelId: 10, citing_subscribers: 100000 }, // self-citation -> should be skipped
          { sourceChannelId: 20, citing_subscribers: 1000 },   // external citation -> 3
        ],
      };
      expect(calculateCitationIndex(channel)).toBe(3);
    });

    it('supports inbound and inbound_mentions keys', () => {
      expect(calculateCitationIndex({ inbound: [{ count: 1, subscribers: 1000 }] })).toBe(3);
      expect(calculateCitationIndex({ inbound_mentions: [{ count: 2, subscribers: 1000 }] })).toBe(6);
    });

    it('tolerates minor clock skew for freshly collected mentions', () => {
      // 5 seconds in the future due to slight client/server clock drift
      const skewedDate = new Date(fixedNow.getTime() + 5000);
      const res = calculateCitationIndex([
        { mentions: 1, citing_subscribers: 1000, date: skewedDate }
      ], fixedNow);
      expect(res).toBe(3);
    });

    it('handles NaN or non-finite subscriber / count values safely', () => {
      expect(calculateCitationIndex([{ count: NaN, citing_subscribers: 1000 }])).toBe(0);
      expect(calculateCitationIndex([{ count: 2, citing_subscribers: NaN }])).toBe(0);
      expect(calculateCitationIndex([{ count: Infinity, citing_subscribers: 1000 }])).toBe(0);
    });

    it('handles formatted subscriber strings with commas, spaces, or underscores', () => {
      expect(calculateCitationIndex([{ mentions: 1, subscribers: '10,000' }])).toBe(4);
      expect(calculateCitationIndex([{ mentions: 1, subscribers: '10 000' }])).toBe(4);
      expect(calculateCitationIndex([{ mentions: 1, subscribers: '10_000' }])).toBe(4);
    });

    it('filters out old mentions with snake_case created_at or published_at', () => {
      const oldMention = {
        mentions: 1,
        subscribers: 1000,
        created_at: new Date('2026-08-01T12:00:00Z'),
      };
      const recentMention = {
        mentions: 1,
        subscribers: 1000,
        published_at: new Date('2026-09-10T12:00:00Z'),
      };
      expect(calculateCitationIndex([oldMention], fixedNow)).toBe(0);
      expect(calculateCitationIndex([recentMention], fixedNow)).toBe(3);
    });

    it('excludes self-citations when snake_case source_channel_id is used', () => {
      const channel = {
        id: 15,
        mentions: [
          { source_channel_id: 15, subscribers: 10000 }, // self-citation
          { source_channel_id: 25, subscribers: 1000 },  // external
        ],
      };
      expect(calculateCitationIndex(channel)).toBe(3);
    });

    it('supports direct numeric strings representing subscriber count', () => {
      expect(calculateCitationIndex('1000')).toBe(3);
      expect(calculateCitationIndex('10,000')).toBe(4);
    });
  });

  describe('getUsernameVariants', () => {
    it('returns deduplicated variants and re-exports the same helper from queries', () => {
      expect(reexportedGetUsernameVariants).toBe(getUsernameVariants);
      expect(getUsernameVariants('test_chan')).toEqual(['test_chan', '@test_chan']);
      expect(getUsernameVariants('@ChannelName')).toEqual([
        'channelname',
        '@channelname',
        'ChannelName',
        '@ChannelName',
      ]);
      expect(getUsernameVariants('  ChannelName  ')).toEqual([
        'channelname',
        '@channelname',
        'ChannelName',
        '@ChannelName',
      ]);
      expect(getUsernameVariants('')).toEqual([]);
      expect(getUsernameVariants('@')).toEqual([]);
    });
  });

  describe('database helpers (getCitationIndexForChannel / getCitationIndicesForChannels)', () => {
    it('skips database access for missing identifiers, empty @ username, and an empty batch', async () => {
      expect(await getCitationIndexForChannel({ id: 1, username: null, tgId: null }, fixedNow)).toBe(0);
      expect(await getCitationIndexForChannel({ id: 1, username: '@', tgId: null }, fixedNow)).toBe(0);
      expect(await getCitationIndicesForChannels([], fixedNow)).toEqual(new Map());
      expect(mockPrisma.mention.groupBy).not.toHaveBeenCalled();
      expect(mockPrisma.mention.findMany).not.toHaveBeenCalled();
    });

    it('uses the donor publication cutoff for both queries even when old mentions were just rewritten', async () => {
      const channel = { id: 1, username: 'target', tgId: null };
      mockPrisma.mention.groupBy.mockResolvedValueOnce([]);
      mockPrisma.mention.findMany.mockResolvedValueOnce([]);
      await getCitationIndexForChannel(channel, fixedNow);
      await getCitationIndicesForChannels([channel], fixedNow);

      for (const query of [mockPrisma.mention.groupBy, mockPrisma.mention.findMany]) {
        expect(query).toHaveBeenCalledWith(expect.objectContaining({
          where: expect.objectContaining({ sourcePost: { publishedAt: { gte: fixedNow } } }),
        }));
        expect(query.mock.calls[0][0].where).not.toHaveProperty('createdAt');
      }
    });

    it('counts repeated inbound mentions from one source without a subscriber snapshot', async () => {
      mockPrisma.mention.findMany.mockResolvedValue([
        { sourceChannelId: 2, targetUsername: 'target', targetTgId: null },
        { sourceChannelId: 2, targetUsername: '@TARGET', targetTgId: null },
      ]);
      mockPrisma.snapshot.findMany.mockResolvedValue([]);
      mockPrisma.post.findMany.mockResolvedValue([{ channelId: 2, subscribersAtPublish: 1000 }]);

      const result = await getCitationIndicesForChannels([{ id: 1, username: 'Target', tgId: null }], fixedNow);
      expect(result.get(1)).toBe(6);
      expect(mockPrisma.post.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ channelId: { in: [2] } }),
      }));
    });

    it('returns zero when a citing channel has no known audience or the database fails', async () => {
      mockPrisma.mention.groupBy.mockResolvedValue([{ sourceChannelId: 2, _count: { id: 1 } }]);
      mockPrisma.mention.findMany.mockResolvedValue([{ sourceChannelId: 2, targetUsername: 'target', targetTgId: null }]);
      mockPrisma.snapshot.findMany.mockResolvedValue([]);
      mockPrisma.post.findMany.mockResolvedValue([]);
      const channel = { id: 1, username: 'target', tgId: null };

      expect(await getCitationIndexForChannel(channel, fixedNow)).toBe(0);
      expect((await getCitationIndicesForChannels([channel], fixedNow)).get(1)).toBe(0);
      mockPrisma.mention.groupBy.mockRejectedValueOnce(new Error('Database unavailable'));
      mockPrisma.mention.findMany.mockRejectedValueOnce(new Error('Database unavailable'));
      expect(await getCitationIndexForChannel(channel, fixedNow)).toBe(0);
      expect((await getCitationIndicesForChannels([channel], fixedNow)).get(1)).toBe(0);
    });

    it('resolves citing subscribers from snapshots and falls back to post subscribersAtPublish', async () => {
      mockPrisma.mention.groupBy.mockResolvedValue([
        { sourceChannelId: 2, _count: { id: 2 } },
        { sourceChannelId: 3, _count: { id: 1 } },
      ]);
      mockPrisma.snapshot.findMany.mockResolvedValue([
        { channelId: 2, membersCount: 1000 }, // log10(1000) = 3 * 2 = 6
      ]);
      mockPrisma.post.findMany.mockResolvedValue([
        { channelId: 3, subscribersAtPublish: 10000 }, // fallback: log10(10000) = 4 * 1 = 4
      ]);

      const score = await getCitationIndexForChannel(
        { id: 1, username: '@MyChannel', tgId: 123456n },
        fixedNow
      );
      expect(score).toBe(10);
      expect(mockPrisma.mention.groupBy).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { targetUsername: { in: ['mychannel', '@mychannel', 'MyChannel', '@MyChannel'] } },
            { targetTgId: 123456n },
          ],
        }),
      }));
      expect(mockPrisma.snapshot.findMany).toHaveBeenCalledTimes(1);
      expect(mockPrisma.post.findMany).toHaveBeenCalledTimes(1);
    });

    it('batch-calculates citation indices and excludes self-citations', async () => {
      mockPrisma.mention.findMany.mockResolvedValue([
        { sourceChannelId: 1, targetUsername: 'ch_one', targetTgId: null }, // self-citation -> ignored
        { sourceChannelId: 2, targetUsername: '@Ch_One', targetTgId: null }, // valid for ch 1
        { sourceChannelId: 2, targetUsername: null, targetTgId: 999n }, // valid for ch 3
      ]);
      mockPrisma.snapshot.findMany.mockResolvedValue([
        { channelId: 2, membersCount: 10000 }, // log10(10000) = 4
      ]);
      mockPrisma.post.findMany.mockResolvedValue([]);

      const map = await getCitationIndicesForChannels(
        [
          { id: 1, username: 'Ch_One', tgId: null },
          { id: 2, username: 'Ch_Two', tgId: null },
          { id: 3, username: null, tgId: '999' },
        ],
        fixedNow
      );

      expect(map.get(1)).toBe(4);
      expect(map.get(2)).toBe(0);
      expect(map.get(3)).toBe(4);
    });
  });
});
