import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  loadPostsAnatomy: vi.fn(),
  resolveRequestNiche: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.auth }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveRequestNiche }));
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.loggerError } }));
vi.mock('@/lib/metrics/post-anatomy', async (original) => {
  const actual = await original<typeof import('@/lib/metrics/post-anatomy')>();
  return {
    ...actual,
    loadPostsAnatomy: mocks.loadPostsAnatomy,
  };
});

import { POST } from '../route';

function makeRequest(body: unknown) {
  return new NextRequest('http://localhost:4000/api/posts/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('POST /api/posts/analyze', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValue({ userId: 7, nicheId: 1, niche: { id: 1 } });
  });

  it('rejects unauthenticated requests with 401', async () => {
    mocks.auth.mockResolvedValue({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });
    const res = await POST(makeRequest({ postIds: [1] }));
    expect(res.status).toBe(401);
  });

  it('returns 400 for malformed JSON, empty array, or more than 5 postIds', async () => {
    expect((await POST(makeRequest('{bad-json'))).status).toBe(400);
    expect((await POST(makeRequest([]))).status).toBe(400);
    expect((await POST(makeRequest({ postIds: [] }))).status).toBe(400);
    expect((await POST(makeRequest({ postIds: [1, 2, 3, 4, 5, 6] }))).status).toBe(400);
    expect(mocks.loadPostsAnatomy).not.toHaveBeenCalled();
  });

  it('returns 404 when a post is missing and 403 when channel access is denied', async () => {
    mocks.loadPostsAnatomy.mockResolvedValueOnce({ status: 'not_found' });
    expect((await POST(makeRequest({ postIds: [10] }))).status).toBe(404);

    mocks.loadPostsAnatomy.mockResolvedValueOnce({ status: 'forbidden' });
    expect((await POST(makeRequest({ postIds: [10] }))).status).toBe(403);
  });

  it('returns 200 with PostAnatomyResponse on success and 500 on unexpected error', async () => {
    const payload = { posts: [{ id: 10 }], myChannelGuidance: null };
    mocks.loadPostsAnatomy.mockResolvedValueOnce({ status: 'ok', data: payload });

    const okRes = await POST(makeRequest({ postIds: [10] }));
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual(payload);
    expect(mocks.loadPostsAnatomy).toHaveBeenCalledWith([10], 7, expect.any(Date), 1);

    mocks.resolveRequestNiche.mockResolvedValueOnce({ userId: 7, nicheId: null, niche: null });
    expect((await POST(makeRequest({ postIds: [10] }))).status).toBe(403);

    mocks.loadPostsAnatomy.mockRejectedValueOnce(new Error('DB down'));
    const errRes = await POST(makeRequest({ postIds: [10] }));
    expect(errRes.status).toBe(500);
  });
});
