import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockVerifyBearerToken = vi.hoisted(() => vi.fn());
const mockFindManyDrafts = vi.hoisted(() => vi.fn());
const mockFindAnalysis = vi.hoisted(() => vi.fn());
const mockCreateDraft = vi.hoisted(() => vi.fn());
const mockFindManyPosts = vi.hoisted(() => vi.fn());
const mockFindFirstSnapshot = vi.hoisted(() => vi.fn());
const mockFindManyUserChannels = vi.hoisted(() => vi.fn());
const mockFindUniqueUserChannel = vi.hoisted(() => vi.fn());
const mockFindUserMyChannel = vi.hoisted(() => vi.fn());
const mockLoadDraftPublicationResults = vi.hoisted(() => vi.fn());
const mockGetBestTimeRecommendation = vi.hoisted(() => vi.fn());
const mockLoadMyChannelVoiceProfile = vi.hoisted(() => vi.fn());
const mockCacheInvalidate = vi.hoisted(() => vi.fn());
const mockResolveRequestNiche = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth', () => ({
  verifyBearerToken: mockVerifyBearerToken,
}));

vi.mock('@/lib/user-niches', () => ({
  resolveRequestNiche: mockResolveRequestNiche,
}));

vi.mock('@/lib/cache', () => ({
  metricsCache: { invalidate: mockCacheInvalidate },
}));

vi.mock('@/lib/user-channels', () => ({
  findUserMyChannel: mockFindUserMyChannel,
}));

vi.mock('@/lib/publication-results', () => ({
  loadDraftPublicationResults: mockLoadDraftPublicationResults,
}));

vi.mock('@/lib/metrics/best-time', () => ({
  getBestTimeRecommendation: mockGetBestTimeRecommendation,
}));

vi.mock('@/lib/my-channel-voice', () => ({
  loadMyChannelVoiceProfile: mockLoadMyChannelVoiceProfile,
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    aiReport: { findFirst: mockFindAnalysis },
    postDraft: {
      findMany: mockFindManyDrafts,
      create: mockCreateDraft,
    },
    post: {
      findMany: mockFindManyPosts,
    },
    snapshot: {
      findFirst: mockFindFirstSnapshot,
    },
    userChannel: {
      findMany: mockFindManyUserChannels,
      findUnique: mockFindUniqueUserChannel,
    },
  },
}));

import { GET, POST } from '../route';

function makeDraftRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 11,
    revision: 1,
    brief: {},
    userId: 5,
    targetChannelId: 3,
    targetChannel: { id: 3, title: 'Мой канал', username: 'mych' },
    title: 'Заголовок',
    draftText: 'Текст черновика',
    status: 'in_progress',
    plannedFor: null,
    note: null,
    targetFormat: 'text',
    variantsJson: JSON.stringify({ hooks: ['Хук 1'], ctas: ['CTA 1'] }),
    sourceAnalysisId: null,
    publishedPostId: null,
    publicationLinkedAt: null,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-01T12:00:00Z'),
    references: [],
    ...overrides,
  };
}

describe('/api/posts/drafts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: 5 });
    mockResolveRequestNiche.mockResolvedValue({ userId: 5, nicheId: 1, niche: { id: 1, defaultCpmCategory: 'general' } });
    mockFindUserMyChannel.mockResolvedValue({ id: 3, title: 'Мой канал', username: 'mych', lastCollectedAt: null });
    mockGetBestTimeRecommendation.mockResolvedValue(null);
    mockLoadMyChannelVoiceProfile.mockResolvedValue(null);
    mockLoadDraftPublicationResults.mockResolvedValue(new Map());
    mockFindManyPosts.mockResolvedValue([]);
    mockFindFirstSnapshot.mockResolvedValue(null);
  });

  it('GET returns empty list for legacy shared secret session (userId null)', async () => {
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: null });
    const req = new NextRequest('http://localhost/api/posts/drafts');
    const res = await GET(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.drafts).toEqual([]);
    expect(data.voiceProfile).toBeNull();
  });

  it('GET rejects invalid status filter with 400', async () => {
    const req = new NextRequest('http://localhost/api/posts/drafts?status=bad');
    const res = await GET(req);
    expect(res.status).toBe(400);
  });

  it('GET keeps suggested slots when channel guidance fails in the active niche', async () => {
    mockFindManyDrafts.mockResolvedValue([]);
    mockFindUserMyChannel.mockRejectedValueOnce(new Error('channel unavailable'));

    const res = await GET(new NextRequest('http://localhost/api/posts/drafts'));
    expect(res.status).toBe(200);
    const { recommendations } = await res.json();
    expect(mockGetBestTimeRecommendation).toHaveBeenCalledWith(5, 1);
    expect(mockFindUserMyChannel).toHaveBeenCalledWith(5, 1);
    expect(recommendations.slots).toHaveLength(4);
    expect(recommendations.formatGuidance).toBeNull();
  });

  it('GET returns serialized drafts with variants and references', async () => {
    mockFindManyDrafts.mockResolvedValue([
      makeDraftRow({
        references: [
          {
            id: 1,
            postId: 77,
            position: 0,
            post: {
              id: 77,
              channelId: 8,
              messageId: 901n,
              text: 'Исходный пост',
              views: 2500,
              forwards: 15,
              publishedAt: new Date('2026-11-30T09:00:00Z'),
              contentType: 'text',
              channel: { title: 'Конкурент', username: 'comp' },
            },
          },
        ],
      }),
    ]);

    const req = new NextRequest('http://localhost/api/posts/drafts');
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(mockFindManyDrafts).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 5, nicheId: 1 },
    }));
    expect(mockLoadDraftPublicationResults).toHaveBeenCalledWith(5, expect.any(Array), 1);
    expect(mockLoadMyChannelVoiceProfile).toHaveBeenCalledWith(5, expect.any(Date), undefined, 1);
    const data = await res.json();
    expect(data.drafts).toHaveLength(1);
    expect(data.drafts[0]).toMatchObject({ revision: 1, brief: {} });
    expect(data.drafts[0].variants).toEqual({ hooks: ['Хук 1'], ctas: ['CTA 1'] });
    expect(data.drafts[0].references[0].post.messageId).toBe('901');

    mockResolveRequestNiche.mockResolvedValueOnce({ userId: 5, nicheId: null, niche: null });
    const emptyRes = await GET(new NextRequest('http://localhost/api/posts/drafts'));
    expect(emptyRes.status).toBe(200);
    expect((await emptyRes.json()).drafts).toEqual([]);
  });

  it('POST creates scratch draft without references (0 refs)', async () => {
    mockCreateDraft.mockResolvedValue(makeDraftRow({ id: 25, title: 'С нуля', draftText: '  Пост с нуля \n' }));
    const req = new NextRequest('http://localhost/api/posts/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'С нуля',
        draftText: '  Пост с нуля \n',
        targetFormat: 'media',
        referencePostIds: [],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.draft.id).toBe(25);
    expect(mockCreateDraft.mock.calls[0][0].data.draftText).toBe('  Пост с нуля \n');
    expect(mockCreateDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 5,
          nicheId: 1,
          targetChannelId: 3,
          targetFormat: 'media',
          references: undefined,
        }),
      }),
    );
  });

  function create(body: unknown) {
    return POST(new NextRequest('http://localhost/api/posts/drafts', {
      method: 'POST', body: JSON.stringify(body),
    }));
  }

  it('accepts a full brief at the limits and checks the analysis owner and niche', async () => {
    const brief = {
      topic: 'x'.repeat(600), goal: 'x'.repeat(600), audience: 'x'.repeat(600),
      angle: 'x'.repeat(300), thesis: 'x'.repeat(1000), tone: 'x'.repeat(300),
      desiredLength: 'x'.repeat(100), requiredFacts: 'x'.repeat(2000),
      constraints: 'x'.repeat(1000), additionalInstructions: 'x'.repeat(1000),
    };
    mockFindAnalysis.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 23 });
    expect((await create({ brief, sourceAnalysisId: 23 })).status).toBe(404);
    expect(mockFindAnalysis.mock.calls[0][0].where).toEqual({ id: 23, type: 'post_analysis', userId: 5, nicheId: 1 });
    expect(mockCreateDraft).not.toHaveBeenCalled();
    mockCreateDraft.mockResolvedValue(makeDraftRow({ brief, sourceAnalysisId: 23 }));
    const res = await create({ brief, sourceAnalysisId: 23 });
    expect(res.status).toBe(201);
    expect(mockCreateDraft.mock.calls[0][0].data).toMatchObject({ brief, sourceAnalysisId: 23 });
    expect((await res.json()).draft).toMatchObject({ brief, revision: 1 });
    for (const [key, value] of Object.entries(brief)) {
      expect((await create({ brief: { [key]: value + 'x' } })).status).toBe(400);
    }
  });

  it.each(['text', [], { topic: false }, { angle: [] }, { targetFormat: 'media' }, { constructor: 'x' }].map(brief => ({ brief })))(
    'rejects invalid brief %j', async ({ brief }) => {
      expect((await create({ brief })).status).toBe(400);
      expect(mockCreateDraft).not.toHaveBeenCalled();
    },
  );

  it('POST rejects >5 referencePostIds with 400', async () => {
    const req = new NextRequest('http://localhost/api/posts/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draftText: 'Текст',
        referencePostIds: [1, 2, 3, 4, 5, 6],
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('POST returns 403 when user has no active access to reference post channel', async () => {
    mockFindManyPosts.mockResolvedValue([
      { id: 10, channelId: 99, channel: { isActive: true } },
    ]);
    mockFindManyUserChannels.mockResolvedValue([]);

    const req = new NextRequest('http://localhost/api/posts/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draftText: 'Текст',
        referencePostIds: [10],
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(403);
  });

  it('POST returns 404 when a reference post is missing', async () => {
    mockFindManyPosts.mockResolvedValue([]);
    const req = new NextRequest('http://localhost/api/posts/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draftText: 'Текст',
        referencePostIds: [10, 11],
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(404);
  });
});
