import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockVerifyBearerToken = vi.hoisted(() => vi.fn());
const mockResolveRequestNiche = vi.hoisted(() => vi.fn());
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

import { DELETE, PATCH } from '../route';

function makeUpdatedDraft(overrides: Record<string, unknown> = {}) {
  return {
    id: 15,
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
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: 5 });
    mockResolveRequestNiche.mockResolvedValue({ userId: 5, nicheId: 2, niche: { id: 2 } });
    mockLoadDraftPublicationResults.mockResolvedValue(new Map());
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
    mockDraftFindFirst.mockResolvedValue(null);
    const req = new NextRequest('http://localhost/api/posts/drafts/99', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'ready' }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: '99' }) });
    expect(res.status).toBe(404);
  });

  it('PATCH links publishedPostId, preserves peer checkpoints and sets status to published', async () => {
    mockDraftFindFirst.mockResolvedValue({ id: 15 });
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
    mockDraftFindFirst.mockResolvedValue({ id: 15 });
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
    mockDraftFindFirst.mockResolvedValue({ id: 15 });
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
