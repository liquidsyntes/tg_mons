import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { transferChannelsBetweenNiches } from '@/lib/niche-channel-transfer';

const enabled =
  process.env.USER_NICHES_INTEGRATION === '1' ||
  process.env.RUN_DB_INTEGRATION_TESTS === 'true';

if (enabled && !new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_ai87_test')) {
  throw new Error('Dedicated test database (*_ai87_test) required');
}

describe('UserNiche PostgreSQL integration', () => {
  afterAll(async () => {
    if (enabled) {
      await prisma.$disconnect();
    }
  });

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
      }
    },
  );

  it.skipIf(!enabled)(
    'moves and copies channels across niches in PostgreSQL while preserving tags/rates and one-mine-per-niche constraint',
    async () => {
      const ts = Date.now() + 100;
      const user = await prisma.user.create({
        data: { username: `niche_transfer_${ts}` },
      });
      const chMineSource = await prisma.channel.create({
        data: { type: 'channel', title: 'Source Mine', tgId: BigInt(ts), username: `src_mine_${ts}` },
      });
      const chMineTarget = await prisma.channel.create({
        data: { type: 'channel', title: 'Target Mine', tgId: BigInt(ts + 1), username: `tgt_mine_${ts}` },
      });
      const chOverlap = await prisma.channel.create({
        data: { type: 'channel', title: 'Overlap Donor', tgId: BigInt(ts + 2), username: `overlap_${ts}` },
      });

      try {
        const sourceNiche = await prisma.userNiche.create({
          data: { userId: user.id, name: 'Основная ниша', defaultCpmCategory: 'general' },
        });
        const targetNiche = await prisma.userNiche.create({
          data: { userId: user.id, name: 'Кофе / Кофейни', defaultCpmCategory: 'business' },
        });

        await prisma.userChannel.createMany({
          data: [
            {
              userId: user.id,
              nicheId: sourceNiche.id,
              channelId: chMineSource.id,
              isMine: true,
              tags: ['Авторский'],
              customAdPriceUah: 1800,
            },
            {
              userId: user.id,
              nicheId: sourceNiche.id,
              channelId: chOverlap.id,
              isMine: false,
              tags: ['Город', 'Афиша'],
              customCpmUah: 320,
            },
            {
              userId: user.id,
              nicheId: targetNiche.id,
              channelId: chMineTarget.id,
              isMine: true,
              tags: ['Мой Кофе'],
            },
            {
              userId: user.id,
              nicheId: targetNiche.id,
              channelId: chOverlap.id,
              isMine: false,
              tags: ['Кофейни'],
              customCpmUah: null,
            },
          ],
        });

        // 1. Copy chMineSource into targetNiche -> remains in sourceNiche with isMine=true, added in targetNiche with isMine=false
        const copyRes = await transferChannelsBetweenNiches({
          userId: user.id,
          sourceNicheId: sourceNiche.id,
          targetNicheId: targetNiche.id,
          channelIds: [chMineSource.id],
          mode: 'copy',
        });
        expect(copyRes.copiedCount).toBe(1);
        expect(copyRes.demotedMineCount).toBe(1);

        const sourceAfterCopy = await prisma.userChannel.findUnique({
          where: { nicheId_channelId: { nicheId: sourceNiche.id, channelId: chMineSource.id } },
        });
        const targetCopy = await prisma.userChannel.findUnique({
          where: { nicheId_channelId: { nicheId: targetNiche.id, channelId: chMineSource.id } },
        });
        expect(sourceAfterCopy?.isMine).toBe(true);
        expect(targetCopy?.isMine).toBe(false);
        expect(targetCopy?.customAdPriceUah).toBe(1800);
        expect(targetCopy?.tags).toEqual(['Авторский']);

        // 2. Move both chMineSource and chOverlap from sourceNiche into targetNiche (both already exist in targetNiche -> merged cleanly!)
        const moveRes = await transferChannelsBetweenNiches({
          userId: user.id,
          sourceNicheId: sourceNiche.id,
          targetNicheId: targetNiche.id,
          channelIds: [chMineSource.id, chOverlap.id],
          mode: 'move',
        });
        expect(moveRes.movedCount).toBe(2);
        expect(moveRes.mergedIntoTargetCount).toBe(2);

        const remainingInSource = await prisma.userChannel.count({
          where: { nicheId: sourceNiche.id },
        });
        expect(remainingInSource).toBe(0);

        const mergedOverlap = await prisma.userChannel.findUnique({
          where: { nicheId_channelId: { nicheId: targetNiche.id, channelId: chOverlap.id } },
        });
        expect(mergedOverlap?.tags).toEqual(['Кофейни', 'Город', 'Афиша']);
        expect(mergedOverlap?.customCpmUah).toBe(320);

        const mineCountInTarget = await prisma.userChannel.count({
          where: { nicheId: targetNiche.id, isMine: true },
        });
        expect(mineCountInTarget).toBe(1);
      } finally {
        await prisma.user.delete({ where: { id: user.id } });
        await prisma.channel.deleteMany({
          where: { id: { in: [chMineSource.id, chMineTarget.id, chOverlap.id] } },
        });
      }
    },
  );
});
