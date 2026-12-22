import { afterAll, expect, it } from 'vitest';
import { getCitationIndexForChannel, getCitationIndicesForChannels } from '@/lib/citations/queries';
import { prisma } from '@/lib/prisma';
import { saveMentions } from '../persister';

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === 'true';

const databaseUrl = process.env.DATABASE_URL ?? '';
if (enabled && (!URL.canParse(databaseUrl) || !/^\/[^/]+_ai87_test$/.test(new URL(databaseUrl).pathname))) {
  throw new Error('Dedicated test database (*_ai87_test) required');
}

afterAll(async () => {
  if (enabled) await prisma.$disconnect();
});

it.skipIf(!enabled)('counts only recent donor posts and preserves mentions on repeated collection', async () => {
  const [db] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (!db.name.endsWith('_ai87_test')) throw new Error('Connected to an unexpected database');

  const now = Date.now();
  const username = `citation_target_${now}`;
  const [donor, target] = await prisma.$transaction([
    prisma.channel.create({ data: { type: 'channel', title: 'Citation donor' } }),
    prisma.channel.create({ data: { type: 'channel', title: 'Citation target', username } }),
  ]);

  try {
    const createPost = (messageId: bigint, ageDays: number) => prisma.post.create({
      data: {
        channelId: donor.id, messageId, subscribersAtPublish: 1000,
        publishedAt: new Date(now - ageDays * 86_400_000),
      },
    });
    const mentions = [{ type: 'mention', targetUsername: username }];
    const expectScores = async (expected: number) => {
      expect(await getCitationIndexForChannel(target)).toBe(expected);
      expect((await getCitationIndicesForChannels([target])).get(target.id)).toBe(expected);
    };

    const old = await createPost(1n, 45);
    await saveMentions(old.id, donor.id, mentions, { publishedAt: old.publishedAt });
    const stored = await prisma.mention.findFirstOrThrow({ where: { sourcePostId: old.id } });
    expect(stored.createdAt).toEqual(old.publishedAt);

    // Reproduce legacy rows stamped at collection time instead of publication.
    await prisma.mention.update({ where: { id: stored.id }, data: { createdAt: new Date(now) } });
    await expectScores(0);

    const recent = await createPost(2n, 1);
    const saveRecent = () => saveMentions(recent.id, donor.id, mentions, { publishedAt: recent.publishedAt });
    const readRecent = () => prisma.mention.findMany({ where: { sourcePostId: recent.id } });
    await saveRecent();
    const first = await readRecent();
    expect(first).toMatchObject([{ createdAt: recent.publishedAt, targetUsername: username }]);
    await saveRecent();
    expect(await readRecent()).toEqual(first);
    await expectScores(3); // One citation weighted by log10(1000).
  } finally {
    // Posts and mentions cascade from these two test channels.
    await prisma.channel.deleteMany({ where: { id: { in: [donor.id, target.id] } } });
  }
});
