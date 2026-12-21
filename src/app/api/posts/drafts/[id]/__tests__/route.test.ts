import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockVerifyBearerToken = vi.hoisted(() => vi.fn());
const mockResolveRequestNiche = vi.hoisted(() => vi.fn());
const mockLockDraft = vi.hoisted(() => vi.fn());
const latestVersion = vi.hoisted(() => vi.fn());
const createVersions = vi.hoisted(() => vi.fn());
const mockDraftFindFirst = vi.hoisted(() => vi.fn());
const mockDraftUpdate = vi.hoisted(() => vi.fn());
const mockDraftDeleteMany = vi.hoisted(() => vi.fn());
const mockPostFindMany = vi.hoisted(() => vi.fn());
const mockPostFindFirst = vi.hoisted(() => vi.fn());
const mockCheckpointCreateMany = vi.hoisted(() => vi.fn());
const mockUserChannelFindMany = vi.hoisted(() => vi.fn());
const mockLoadDraftPublicationResults = vi.hoisted(() => vi.fn());
const mockCacheInvalidate = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth', () => ({
  verifyBearerToken: mockVerifyBearerToken,
}));

vi.mock('@/lib/user-niches', () => ({
  resolveRequestNiche: mockResolveRequestNiche,
}));

vi.mock('@/lib/cache', () => ({
  metricsCache: { invalidate: mockCacheInvalidate },
}));

vi.mock('@/lib/publication-results', () => ({
  loadDraftPublicationResults: mockLoadDraftPublicationResults,
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    postDraft: {
      findFirst: mockDraftFindFirst,
      deleteMany: mockDraftDeleteMany,
    },
    post: {
      findMany: mockPostFindMany,
    },
    userChannel: {
      findMany: mockUserChannelFindMany,
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        $queryRaw: mockLockDraft,
        postDraftVersion: { findFirst: latestVersion, createMany: createVersions },
        userChannel: { findMany: mockUserChannelFindMany },
        post: {
          findFirst: mockPostFindFirst,
          findMany: mockPostFindMany,
        },
        postPerformanceCheckpoint: {
          createMany: mockCheckpointCreateMany,
        },
        postDraft: {
          update: mockDraftUpdate,
        },
      }),
  },
}));

import { DELETE, GET, PATCH } from '../route';

function makeUpdatedDraft(overrides: Record<string, unknown> = {}) {
  return {
    id: 15,
    revision: 2,
    brief: {},
    userId: 5,
    targetChannelId: 3,
    targetChannel: { id: 3, title: 'Мой канал', username: 'mych' },
    title: 'Обновлено',
    draftText: 'Готовый текст',
    status: 'ready',
    plannedFor: null,
    note: null,
    targetFormat: 'media',
    variantsJson: null,
    sourceAnalysisId: null,
    publishedPostId: null,
    publicationLinkedAt: null,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-01T12:00:00Z'),
    references: [],
    ...overrides,
  };
}

describe('/api/posts/drafts/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLockDraft.mockResolvedValue([makeUpdatedDraft({ revision: 1 })]);
    latestVersion.mockResolvedValue(null);
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: 5 });
    mockResolveRequestNiche.mockResolvedValue({ userId: 5, nicheId: 2, niche: { id: 2 } });
    mockLoadDraftPublicationResults.mockResolvedValue(new Map());
  });

  const params = { params: Promise.resolve({ id: '15' }) };
  const url = 'http://localhost/api/posts/drafts/15';
  function patch(body: unknown) {
    return PATCH(new NextRequest(url, { method: 'PATCH', body: JSON.stringify(body) }), params);
  }

  it('GET returns only one scoped draft and its publication result', async () => {
    const row = makeUpdatedDraft({ brief: { topic: 'Тема' } });
    mockDraftFindFirst.mockResolvedValue(row);
    const res = await GET(new NextRequest(url), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ draft: expect.objectContaining({ brief: row.brief, revision: 2 }) });
    expect(mockDraftFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 15, userId: 5, nicheId: 2 },
    }));
    expect(mockLoadDraftPublicationResults).toHaveBeenCalledWith(5, [row], 2);
  });

  it('GET rejects invalid IDs, master sessions and missing or inaccessible drafts', async () => {
    const req = new NextRequest(url);
    expect((await GET(req, { params: Promise.resolve({ id: '2147483648' }) })).status).toBe(400);
    mockVerifyBearerToken.mockResolvedValueOnce({ authorized: true, userId: null });
    expect((await GET(req, params)).status).toBe(403);
    mockResolveRequestNiche.mockResolvedValueOnce({ nicheId: null });
    expect((await GET(req, params)).status).toBe(404);
    expect(mockDraftFindFirst).not.toHaveBeenCalled();
    mockDraftFindFirst.mockResolvedValue(null);
    expect((await GET(req, params)).status).toBe(404);
  });

  it.each([null, '1', 0, -1, 1.1, 2147483648])('rejects expectedRevision %j', async expectedRevision => {
    expect((await patch({ expectedRevision, draftText: 'x' })).status).toBe(400);
    expect(mockLockDraft).not.toHaveBeenCalled();
  });

  it('rejects a stale edit before touching references, checkpoints or cache', async () => {
    const res = await patch({ expectedRevision: 2, referencePostIds: [44], publishedPostId: 123 });
    expect(res.status).toBe(409);
    expect(mockPostFindFirst).not.toHaveBeenCalled();
    expect(mockCheckpointCreateMany).not.toHaveBeenCalled();
    expect(mockDraftUpdate).not.toHaveBeenCalled();
    expect(mockCacheInvalidate).not.toHaveBeenCalled();
  });

  it.each([
    [{ topic: ' Новая ', angle: null, goal: ' ' }, { topic: 'Новая', tone: 'Спокойный' }],
    [null, {}],
    [{}, { topic: 'Тема', tone: 'Спокойный', goal: 'Цель', angle: 'Угол' }],
  ])('merges or clears brief %j and increments revision', async (brief, result) => {
    mockLockDraft.mockResolvedValue([makeUpdatedDraft({ revision: 1, brief: { topic: 'Тема', tone: 'Спокойный', goal: 'Цель', angle: 'Угол' } })]);
    mockDraftUpdate.mockResolvedValue(makeUpdatedDraft({ brief: result }));
    const res = await patch({ brief, expectedRevision: 1 });
    expect(res.status).toBe(200);
    expect(mockDraftUpdate.mock.calls[0][0].data).toEqual({ brief: result, revision: { increment: 1 } });
    expect((await res.json()).draft).toMatchObject({ revision: 2, brief: result });
  });

  it('preserves edge whitespace in AI edits and history and counts it towards storage', async () => {
    const draftText = '  До\n<b>После</b>  \n';
    mockDraftUpdate.mockResolvedValue(makeUpdatedDraft({ draftText }));
    expect((await patch({ expectedRevision: 1, draftText, versionReason: 'ai_edit' })).status).toBe(200);
    expect(mockDraftUpdate.mock.calls[0][0].data.draftText).toBe(draftText);
    expect(createVersions.mock.calls[0][0].data.at(-1)).toMatchObject({ draftText, reason: 'ai_edit' });
    expect((await patch({ draftText: ' '.repeat(8001) })).status).toBe(400);
  });

  it('records the board edit and its original once, without storing publication data', async () => {
    mockDraftUpdate.mockResolvedValue(makeUpdatedDraft({ draftText: 'B' }));
    expect((await patch({ expectedRevision: 1, draftText: 'B' })).status).toBe(200);
    const fields = { draftId: 15, brief: {}, title: 'Обновлено', targetFormat: 'media' };
    expect(createVersions).toHaveBeenCalledWith({ data: [
      { ...fields, number: 1, draftText: 'Готовый текст', reason: 'initial' },
      { ...fields, number: 2, draftText: 'B', reason: 'manual' },
    ] });
    latestVersion.mockResolvedValue({ ...fields, number: 2, draftText: 'B' });
    mockLockDraft.mockResolvedValue([makeUpdatedDraft({ draftText: 'B' })]);
    await patch({ expectedRevision: 2, draftText: 'B' });
    expect(createVersions).toHaveBeenCalledTimes(1);
  });

  it('rejects reserved version reasons and skips snapshots for plan-only edits', async () => {
    expect((await patch({ versionReason: 'restore' })).status).toBe(400);
    mockDraftUpdate.mockResolvedValue(makeUpdatedDraft());
    expect((await patch({ status: 'ready', note: 'Note' })).status).toBe(200);
    expect(latestVersion).not.toHaveBeenCalled();
  });

  it('rejects malformed brief updates without writing', async () => {
    expect((await patch({ brief: { goal: 10 } })).status).toBe(400);
    expect(mockDraftUpdate).not.toHaveBeenCalled();
  });

  it('PATCH rejects invalid draft ID with 400', async () => {
    const req = new NextRequest('http://localhost/api/posts/drafts/abc', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'ready' }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: 'abc' }) });
    expect(res.status).toBe(400);
  });

  it('PATCH returns 404 if draft belongs to another user or does not exist', async () => {
    mockLockDraft.mockResolvedValue([]);
    const req = new NextRequest('http://localhost/api/posts/drafts/99', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'ready' }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: '99' }) });
    expect(res.status).toBe(404);
  });

  it('PATCH links publishedPostId, preserves peer checkpoints and sets status to published', async () => {
    mockPostFindFirst.mockResolvedValue({
      id: 700,
      channelId: 3,
      contentType: 'text',
      isAd: false,
      publishedAt: new Date('2026-12-01T10:00:00Z'),
      snapshots: [],
      performanceCheckpoints: [],
    });
    mockPostFindMany.mockResolvedValue([
      {
        id: 699,
        publishedAt: new Date('2026-11-28T10:00:00Z'),
        snapshots: [
          { views: 1200, collectedAt: new Date('2026-11-29T10:00:00Z') },
        ],
        performanceCheckpoints: [],
      },
    ]);
    mockDraftUpdate.mockResolvedValue(
      makeUpdatedDraft({
        status: 'published',
        publishedPostId: 700,
        publicationLinkedAt: new Date('2026-12-01T12:00:00Z'),
      }),
    );

    const req = new NextRequest('http://localhost/api/posts/drafts/15', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publishedPostId: 700 }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: '15' }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.draft.status).toBe('published');
    expect(data.draft.publishedPostId).toBe(700);
    expect(mockCheckpointCreateMany).toHaveBeenCalled();
  });

  it('PATCH returns 403 when publishedPostId is not in user My Channel', async () => {
    mockPostFindFirst.mockResolvedValue(null);

    const req = new NextRequest('http://localhost/api/posts/drafts/15', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publishedPostId: 700 }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: '15' }) });
    expect(res.status).toBe(403);
  });

  it('PATCH replaces references when referencePostIds passed', async () => {
    mockPostFindMany.mockResolvedValue([{ id: 42, channelId: 9, channel: { isActive: true } }]);
    mockUserChannelFindMany.mockResolvedValue([{ channelId: 9 }]);
    mockDraftUpdate.mockResolvedValue(makeUpdatedDraft());

    const req = new NextRequest('http://localhost/api/posts/drafts/15', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referencePostIds: [42], targetFormat: 'media' }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: '15' }) });
    expect(res.status).toBe(200);
    expect(mockDraftUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetFormat: 'media',
          references: { deleteMany: {}, create: [{ postId: 42, position: 0 }] },
        }),
      }),
    );
  });

  it('DELETE deletes user draft and returns 404 when not owned', async () => {
    mockDraftDeleteMany.mockResolvedValue({ count: 0 });
    const reqMissing = new NextRequest('http://localhost/api/posts/drafts/15', { method: 'DELETE' });
    const resMissing = await DELETE(reqMissing, { params: Promise.resolve({ id: '15' }) });
    expect(resMissing.status).toBe(404);

    mockDraftDeleteMany.mockResolvedValue({ count: 1 });
    const reqOk = new NextRequest('http://localhost/api/posts/drafts/15', { method: 'DELETE' });
    const resOk = await DELETE(reqOk, { params: Promise.resolve({ id: '15' }) });
    expect(resOk.status).toBe(200);
    const data = await resOk.json();
    expect(data).toEqual({ success: true, id: 15 });
    expect(mockDraftDeleteMany).toHaveBeenCalledWith({
      where: { id: 15, userId: 5, nicheId: 2 },
    });

    mockResolveRequestNiche.mockResolvedValueOnce({ userId: 5, nicheId: null, niche: null });
    const noNicheRes = await PATCH(
      new NextRequest('http://localhost/api/posts/drafts/15', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'ready' }),
      }),
      { params: Promise.resolve({ id: '15' }) },
    );
    expect(noNicheRes.status).toBe(404);
  });
});
