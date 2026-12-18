import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { GET, PATCH, DELETE } from '../route';
import { POST as create } from '../../route';
import { GET as versions, POST as checkpoint } from '../versions/route';
import { POST as restore } from '../versions/[versionId]/restore/route';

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

    const history = async () => (await (await versions(new NextRequest(url), params)).json()).versions;
    const post = (body: unknown) => new NextRequest(url, { method: 'POST', body: JSON.stringify(body) });
    const revert = (versionId: number, expectedRevision: number, working?: unknown) =>
      restore(post({ expectedRevision, working }), {
        params: Promise.resolve({ id: String(draft.id), versionId: String(versionId) }),
      });
    const [changed, original] = await history();
    expect(original).toMatchObject({ draftText: 'Original', number: 1, reason: 'initial' });
    expect(changed).toMatchObject({ draftText: winner, number: 2, reason: 'manual' });
    const copyBody = { copyFrom: { draftId: draft.id, versionId: original.id } };
    verify.mockResolvedValue({ authorized: true, userId: stranger.id });
    expect((await versions(new NextRequest(url), params)).status).toBe(404);
    expect((await checkpoint(post({ expectedRevision: 2 }), params)).status).toBe(404);
    expect((await revert(original.id, 2)).status).toBe(404);
    expect((await create(post(copyBody))).status).toBe(404);
    verify.mockResolvedValue({ authorized: true, userId });
    await prisma.user.update({ where: { id: userId }, data: { activeNicheId: other.id } });
    expect((await versions(new NextRequest(url), params)).status).toBe(404);
    expect((await revert(original.id, 2)).status).toBe(404);
    expect((await create(post(copyBody))).status).toBe(404);
    await prisma.user.update({ where: { id: userId }, data: { activeNicheId: nicheId } });

    const copy = (await (await create(post(copyBody))).json()).draft;
    expect(copy).toMatchObject({
      draftText: 'Original', brief: { goal: 'Keep' }, status: 'idea', plannedFor: null,
      publishedPostId: null, publicationLinkedAt: null, publicationResult: { state: 'unlinked' },
      references: [], variants: null, note: null, revision: 1,
    });
    const copyVersion = await prisma.postDraftVersion.findFirstOrThrow({ where: { draftId: copy.id } });
    expect((await revert(copyVersion.id, 2)).status).toBe(404);
    expect((await create(post({ copyFrom: { draftId: draft.id, versionId: copyVersion.id } }))).status).toBe(404);
    expect(await history()).toHaveLength(2);
    const races = await Promise.all([revert(original.id, 2), revert(original.id, 2)]);
    expect(races.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await history()).toMatchObject([
      { number: 3, draftText: 'Original', reason: 'restore' }, changed, original,
    ]);
    expect(await prisma.postDraft.findUnique({ where: { id: draft.id } })).toMatchObject({
      ...preserved, revision: 3, draftText: 'Original', brief: { goal: 'Keep' },
    });
    expect((await revert(changed.id, 3, { draftText: 'Local' })).status).toBe(200);
    expect((await history()).slice(0, 2)).toMatchObject([
      { number: 5, draftText: winner, reason: 'restore' },
      { number: 4, draftText: 'Local', reason: 'before_restore' },
    ]);
    expect((await checkpoint(post({ expectedRevision: 4 }), params)).status).toBe(200);
    expect((await checkpoint(post({ expectedRevision: 4 }), params)).status).toBe(409);
    expect(await history()).toHaveLength(5);

    await prisma.userChannel.update({ where: { id: access.id }, data: { isActive: false } });
    expect((await (await read()).json()).draft.references).toEqual([]);
    const legacy = await patch({ note: 'Changed' });
    expect((await legacy.json()).draft).toMatchObject({ revision: 6, references: [], draftText: winner });
    expect(await prisma.postDraftReference.count({ where: { draftId: draft.id } })).toBe(1);
    expect((await DELETE(new NextRequest(url), { params: Promise.resolve({ id: String(copy.id) }) })).status).toBe(200);
    expect(await prisma.postDraftVersion.count({ where: { draftId: copy.id } })).toBe(0);
    expect(await history()).toHaveLength(5);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [user.id, stranger.id] } } });
    await prisma.channel.delete({ where: { id: channel.id } });
  }
});

it.skipIf(!enabled)('retains the last 50 snapshots independently of autosave revisions', async () => {
  const user = await prisma.user.create({
    data: { username: 'versions_' + Date.now(), niches: { create: { name: 'Versions' } } },
    include: { niches: true },
  });
  try {
    verify.mockResolvedValue({ authorized: true, userId: user.id });
    const draft = await prisma.postDraft.create({
      data: { userId: user.id, nicheId: user.niches[0].id, draftText: 'A' },
    });
    const params = { params: Promise.resolve({ id: String(draft.id) }) };
    const url = 'http://localhost/api/posts/drafts/' + draft.id;
    const patch = (expectedRevision: number, draftText: string, versionReason: string) =>
      PATCH(new NextRequest(url, {
        method: 'PATCH', body: JSON.stringify({ draftText, expectedRevision, versionReason }),
      }), params);
    expect((await patch(1, 'B', 'autosave')).status).toBe(200);
    expect((await patch(2, 'C', 'autosave')).status).toBe(200);
    const where = { draftId: draft.id };
    expect(await prisma.postDraftVersion.findMany({ where })).toMatchObject([{ draftText: 'A' }]);
    expect((await patch(3, 'AI', 'ai_generation')).status).toBe(200);
    expect((await patch(4, 'Edited', 'ai_edit')).status).toBe(200);
    expect(await prisma.postDraftVersion.findMany({ where, orderBy: { number: 'asc' } })).toMatchObject([
      { draftText: 'A' }, { draftText: 'C' }, { reason: 'ai_generation' }, { reason: 'ai_edit' },
    ]);
    await prisma.postDraftVersion.createMany({
      data: Array.from({ length: 46 }, (_, index) => ({
        draftId: draft.id, number: index + 5, reason: 'manual' as const,
        draftText: String(index), brief: {}, targetFormat: 'text',
      })),
    });
    expect((await patch(5, 'Last', 'manual')).status).toBe(200);
    const rows = await prisma.postDraftVersion.findMany({ where, orderBy: { number: 'desc' } });
    expect(rows).toHaveLength(50);
    expect(rows[0]).toMatchObject({ number: 51, draftText: 'Last' });
    expect(rows[49]).toMatchObject({ number: 2, draftText: 'C' });
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
  }
});

it.skipIf(!enabled)('replays a concurrent Studio POST only for the same owner and niche', async () => {
  const user = await prisma.user.create({
    data: { username: 'retry_' + Date.now(), niches: { create: [{ name: 'First' }, { name: 'Second' }] } },
    include: { niches: true },
  });
  try {
    verify.mockResolvedValue({ authorized: true, userId: user.id });
    const creationKey = crypto.randomUUID();
    const post = (nicheId: number, owner = user.id) => create(new NextRequest('http://localhost/api/posts/drafts', {
      method: 'POST',
      headers: { 'X-Niche-Id': String(nicheId), 'X-Studio-User': String(owner) },
      body: JSON.stringify({ creationKey, draftText: 'Retry', versionReason: 'autosave' }),
    }));
    const [a, b] = user.niches;
    const results = await Promise.all([post(a.id), post(a.id)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 201]);
    const ids = await Promise.all(results.map(async r => (await r.json()).draft.id));
    expect(ids[0]).toBe(ids[1]);
    const conflict = await PATCH(new NextRequest('http://localhost/api/posts/drafts/' + ids[0], {
      method: 'PATCH', headers: { 'X-Niche-Id': String(a.id), 'X-Studio-User': String(user.id) },
      body: JSON.stringify({ expectedRevision: 2, draftText: 'Stale' }),
    }), { params: Promise.resolve({ id: String(ids[0]) }) });
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).draft).toMatchObject({ revision: 1, draftText: 'Retry' });
    expect((await post(a.id, user.id + 1)).status).toBe(403);
    expect((await post(b.id)).status).toBe(201);
    expect(await prisma.postDraft.count({ where: { userId: user.id, creationKey } })).toBe(2);
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
  }
});
