import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { GET, PATCH } from '../route';

const verify = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', () => ({ verifyBearerToken: verify }));

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === 'true';
if (enabled && !new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_ai87_test')) {
  throw new Error('Dedicated test database required');
}

it.skipIf(!enabled)('serializes concurrent draft edits and hides revoked references', async () => {
  const user = await prisma.user.create({ data: { username: 'draft_' + Date.now() } });
  const stranger = await prisma.user.create({
    data: { username: 'stranger_' + Date.now(), niches: { create: { name: 'Separate' } } },
  });
  const channel = await prisma.channel.create({ data: { type: 'channel', title: 'Draft test' } });
  try {
    const userId = user.id;
    const channelId = channel.id;
    const niche = await prisma.userNiche.create({ data: { userId, name: 'Draft test' } });
    const nicheId = niche.id;
    const other = await prisma.userNiche.create({ data: { userId, name: 'Other' } });
    const access = await prisma.userChannel.create({ data: { userId, channelId, nicheId, isMine: true } });
    const [ref, target] = await Promise.all([1n, 2n].map(messageId =>
      prisma.post.create({ data: { messageId, channelId, publishedAt: new Date() } }),
    ));
    const preserved = {
      title: 'Title', status: 'published', note: 'Note', targetFormat: 'media',
      plannedFor: new Date(), publishedPostId: target.id, publicationLinkedAt: new Date(),
      sourceAnalysisId: 42, variantsJson: JSON.stringify({ hooks: ['Hook'], ctas: [] }),
    };
    const draft = await prisma.postDraft.create({
      data: {
        ...preserved, userId, nicheId, draftText: 'Original', brief: { goal: 'Keep' },
        references: { create: { postId: ref.id } },
      },
    });
    const url = 'http://localhost/api/posts/drafts/' + draft.id;
    const params = { params: Promise.resolve({ id: String(draft.id) }) };
    const read = () => GET(new NextRequest(url), params);
    const patch = (body: unknown) => PATCH(new NextRequest(url, {
      method: 'PATCH', body: JSON.stringify(body),
    }), params);

    verify.mockResolvedValue({ authorized: true, userId: stranger.id });
    expect((await read()).status).toBe(404);
    expect((await patch({ draftText: 'Wrong user' })).status).toBe(404);

    verify.mockResolvedValue({ authorized: true, userId });
    await prisma.user.update({ where: { id: userId }, data: { activeNicheId: other.id } });
    expect((await read()).status).toBe(404);
    expect((await patch({ draftText: 'Other niche' })).status).toBe(404);
    await prisma.user.update({ where: { id: userId }, data: { activeNicheId: nicheId } });
    expect((await (await read()).json()).draft.references).toHaveLength(1);

    const responses = await Promise.all(['First', 'Second'].map(draftText =>
      patch({ expectedRevision: 1, draftText, brief: { topic: draftText } }),
    ));
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    const winner = responses[0].ok ? 'First' : 'Second';
    expect((await patch({ expectedRevision: 1, referencePostIds: [], publishedPostId: null })).status).toBe(409);
    const saved = await prisma.postDraft.findUniqueOrThrow({
      where: { id: draft.id }, include: { references: true },
    });
    expect(saved).toMatchObject({
      ...preserved, revision: 2, draftText: winner, brief: { topic: winner, goal: 'Keep' },
      references: [{ postId: ref.id }],
    });

    await prisma.userChannel.update({ where: { id: access.id }, data: { isActive: false } });
    expect((await (await read()).json()).draft.references).toEqual([]);
    const legacy = await patch({ note: 'Changed' });
    expect((await legacy.json()).draft).toMatchObject({ revision: 3, references: [], draftText: winner });
    expect(await prisma.postDraftReference.count({ where: { draftId: draft.id } })).toBe(1);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [user.id, stranger.id] } } });
    await prisma.channel.delete({ where: { id: channel.id } });
  }
});
