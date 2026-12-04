import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  resolveNiche: vi.fn(),
  opFindUnique: vi.fn(),
  reportFindMany: vi.fn(),
  saveAiReport: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.auth }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveNiche }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    aiOperation: { findUnique: mocks.opFindUnique },
    aiReport: { findMany: mocks.reportFindMany },
  },
}));
vi.mock('@/lib/ai-reports', () => ({ saveAiReport: mocks.saveAiReport }));
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.loggerError } }));

import { POST } from '../route';

function makeRequest(body: unknown) {
  return new NextRequest('http://localhost:4000/api/reports/post-analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const sampleOperationResponse = {
  analysis: {
    verdict: 'Пост сработал за счёт конкретного вопроса в зачине',
    performanceSummary: '2x к медиане канала',
    postBreakdowns: [
      {
        postId: 10,
        hookMechanism: 'Вопрос',
        quote: 'Почему так?',
        structureFlow: 'Абзацы',
        triggers: ['Любопытство'],
        weaknesses: [],
      },
    ],
    comparativeSynthesis: null,
    takeaways: [
      {
        referencePostId: 10,
        headline: 'Идея',
        format: 'Короткий пост',
        hook: 'Заход',
        outline: 'План',
      },
    ],
  },
  meta: {
    postIds: [10],
    channelIds: [5],
    channelTitles: ['Канал 5'],
    generatedAt: '2026-11-20T12:00:00.000Z',
    myChannelTitle: null,
  },
};

describe('POST /api/reports/post-analysis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.resolveNiche.mockImplementation(async (_req: unknown, userId: number | null) => ({
      userId,
      nicheId: userId !== null ? 1 : null,
      niche: userId !== null ? { id: 1, userId, name: 'Основная ниша' } : null,
    }));
    mocks.reportFindMany.mockResolvedValue([]);
    mocks.saveAiReport.mockResolvedValue(42);
  });

  it('rejects unauthenticated requests with 401 and invalid operationId with 400', async () => {
    mocks.auth.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });
    expect((await POST(makeRequest({ operationId: 'op_12345678' }))).status).toBe(401);

    expect((await POST(makeRequest('{bad'))).status).toBe(400);
    expect((await POST(makeRequest({ operationId: 'bad' }))).status).toBe(400);
    expect(mocks.opFindUnique).not.toHaveBeenCalled();
  });

  it('returns 404 when operation is missing or not SUCCEEDED', async () => {
    mocks.opFindUnique.mockResolvedValueOnce(null);
    expect((await POST(makeRequest({ operationId: 'op_12345678' }))).status).toBe(404);

    mocks.opFindUnique.mockResolvedValueOnce({
      id: 'op_12345678',
      userId: 7,
      kind: 'post-analysis',
      status: 'RUNNING',
      response: null,
    });
    expect((await POST(makeRequest({ operationId: 'op_12345678' }))).status).toBe(404);
  });

  it('returns 403 when operation belongs to another user', async () => {
    mocks.opFindUnique.mockResolvedValueOnce({
      id: 'op_12345678',
      userId: 99,
      kind: 'post-analysis',
      status: 'SUCCEEDED',
      response: sampleOperationResponse,
    });
    expect((await POST(makeRequest({ operationId: 'op_12345678' }))).status).toBe(403);
    expect(mocks.saveAiReport).not.toHaveBeenCalled();
  });

  it('saves single-channel report with channelId and multi-channel report with null channelId', async () => {
    mocks.opFindUnique.mockResolvedValueOnce({
      id: 'op_12345678',
      userId: 7,
      kind: 'post-analysis',
      status: 'SUCCEEDED',
      response: sampleOperationResponse,
    });

    const singleRes = await POST(makeRequest({ operationId: 'op_12345678' }));
    expect(singleRes.status).toBe(200);
    expect(await singleRes.json()).toEqual({ reportId: 42, alreadySaved: false });
    expect(mocks.saveAiReport).toHaveBeenCalledWith(5, 'post_analysis', expect.any(String), 7, 1);

    mocks.opFindUnique.mockResolvedValueOnce({
      id: 'op_abcdefgh',
      userId: 7,
      kind: 'post-analysis',
      status: 'SUCCEEDED',
      response: {
        ...sampleOperationResponse,
        meta: { ...sampleOperationResponse.meta, channelIds: [5, 8], channelTitles: ['Канал 5', 'Канал 8'] },
      },
    });
    mocks.saveAiReport.mockResolvedValueOnce(43);

    const multiRes = await POST(makeRequest({ operationId: 'op_abcdefgh' }));
    expect(multiRes.status).toBe(200);
    expect(await multiRes.json()).toEqual({ reportId: 43, alreadySaved: false });
    expect(mocks.saveAiReport).toHaveBeenLastCalledWith(null, 'post_analysis', expect.any(String), 7, 1);
  });

  it('is idempotent when operationId was already saved to AiReport', async () => {
    mocks.opFindUnique.mockResolvedValueOnce({
      id: 'op_12345678',
      userId: 7,
      kind: 'post-analysis',
      status: 'SUCCEEDED',
      response: sampleOperationResponse,
    });
    mocks.reportFindMany.mockResolvedValueOnce([
      {
        id: 77,
        content: JSON.stringify({
          analysis: sampleOperationResponse.analysis,
          meta: { ...sampleOperationResponse.meta, operationId: 'op_12345678' },
        }),
      },
    ]);

    const res = await POST(makeRequest({ operationId: 'op_12345678' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reportId: 77, alreadySaved: true });
    expect(mocks.saveAiReport).not.toHaveBeenCalled();
  });
});
