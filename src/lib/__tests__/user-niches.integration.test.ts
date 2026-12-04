import { describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';

const enabled =
  process.env.USER_NICHES_INTEGRATION === '1' ||
  process.env.RUN_DB_INTEGRATION_TESTS === 'true';

if (enabled && !new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_ai87_test')) {
  throw new Error('Dedicated test database (*_ai87_test) required');
}

describe('UserNiche PostgreSQL integration', () => {
  it.skipIf(!enabled)(
    'allows the same Channel in two niches of one user, isolates isMine per niche, and preserves shared Channel when one niche is deleted',
    async () => {
      const ts = Date.now();
      const user = await prisma.user.create({
        data: { username: `niche_int_${ts}` },
      });
      const sharedChannel = await prisma.channel.create({
        data: {
          type: 'channel',
          title: 'Shared Donor Channel',
          tgId: BigInt(ts),
          username: `shared_donor_${ts}`,
        },
      });
      const mineA = await prisma.channel.create({
        data: {
          type: 'channel',
          title: 'My Coffee Channel',
          tgId: BigInt(ts + 1),
          username: `coffee_mine_${ts}`,
        },
      });
      const mineB = await prisma.channel.create({
        data: {
          type: 'channel',
          title: 'My Second Channel',
          tgId: BigInt(ts + 2),
          username: `second_mine_${ts}`,
        },
      });

      try {
        const nicheA = await prisma.userNiche.create({
          data: { userId: user.id, name: 'Кофейни', defaultCpmCategory: 'business' },
        });
        const nicheB = await prisma.userNiche.create({
          data: { userId: user.id, name: 'Бары', defaultCpmCategory: 'entertainment' },
        });

        // Case-insensitive unique name index per user
        await expect(
          prisma.userNiche.create({
            data: { userId: user.id, name: '  кофейни  ' },
          }),
        ).rejects.toThrow();

        // Same shared channel added to both niches of the same user with independent tags
        await prisma.userChannel.create({
          data: {
            userId: user.id,
            nicheId: nicheA.id,
            channelId: sharedChannel.id,
            tags: ['Донор-А'],
            isMine: false,
          },
        });
        await prisma.userChannel.create({
          data: {
            userId: user.id,
            nicheId: nicheB.id,
            channelId: sharedChannel.id,
            tags: ['Донор-Б'],
            isMine: false,
          },
        });

        // Independent isMine = true in Niche A and Niche B
        await prisma.userChannel.create({
          data: {
            userId: user.id,
            nicheId: nicheA.id,
            channelId: mineA.id,
            isMine: true,
          },
        });
        await prisma.userChannel.create({
          data: {
            userId: user.id,
            nicheId: nicheB.id,
            channelId: mineB.id,
            isMine: true,
          },
        });

        // Partial unique index user_channels_one_mine_per_niche_idx rejects a 2nd isMine in Niche A
        await expect(
          prisma.userChannel.update({
            where: { nicheId_channelId: { nicheId: nicheA.id, channelId: sharedChannel.id } },
            data: { isMine: true },
          }),
        ).rejects.toThrow();

        // Deleting Niche A removes Niche A subscription but preserves Niche B subscription & shared Channel
        await prisma.userNiche.delete({ where: { id: nicheA.id } });

        const remainingSubs = await prisma.userChannel.findMany({
          where: { channelId: sharedChannel.id },
        });
        expect(remainingSubs).toHaveLength(1);
        expect(remainingSubs[0].nicheId).toBe(nicheB.id);
        expect(remainingSubs[0].tags).toEqual(['Донор-Б']);

        const stillExists = await prisma.channel.findUnique({ where: { id: sharedChannel.id } });
        expect(stillExists).not.toBeNull();
      } finally {
        await prisma.user.delete({ where: { id: user.id } });
        await prisma.channel.deleteMany({
          where: { id: { in: [sharedChannel.id, mineA.id, mineB.id] } },
        });
        await prisma.$disconnect();
      }
    },
  );
});
