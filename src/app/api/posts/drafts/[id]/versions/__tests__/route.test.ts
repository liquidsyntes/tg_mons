import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '../route';

const mocks = vi.hoisted(() => ({
  verify: vi.fn(), find: vi.fn(), lock: vi.fn(), update: vi.fn(), insert: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verify }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: async () => ({ nicheId: 3 }) }));
vi.mock('@/lib/publication-results', () => ({ loadDraftPublicationResults: async () => new Map() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    postDraft: { findFirst: mocks.find },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn({
      $queryRaw: mocks.lock,
      postDraft: { update: mocks.update },
      postDraftVersion: { findFirst: async () => null, createMany: mocks.insert },
    }),
  },
}));

const params = { params: Promise.resolve({ id: '7' }) };
const url = 'http://localhost/api/posts/drafts/7/versions';
const save = (body: unknown) => POST(new NextRequest(url, { method: 'POST', body: JSON.stringify(body) }), params);
const initial = { title: null, draftText: 'A', targetFormat: 'text', brief: { goal: 'Keep' } };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockResolvedValue({ authorized: true, userId: 2 });
  mocks.lock.mockResolvedValue([{ revision: 1, ...initial }]);
});

it('scopes the history to the owner and active niche and handles empty and inaccessible drafts', async () => {
  mocks.find.mockResolvedValueOnce(null).mockResolvedValueOnce({ revision: 1, versions: [] });
  expect((await GET(new NextRequest(url), params)).status).toBe(404);
  expect(await (await GET(new NextRequest(url), params)).json()).toEqual({ revision: 1, limit: 50, versions: [] });
  expect(mocks.find.mock.calls[0][0].where).toEqual({ id: 7, userId: 2, nicheId: 3 });
  mocks.verify.mockResolvedValue({ authorized: true, userId: null });
  expect((await save({ expectedRevision: 1 })).status).toBe(403);
  expect((await GET(new NextRequest(url), params)).status).toBe(403);
  expect(mocks.lock).not.toHaveBeenCalled();
});

it('creates a checkpoint from live input, preserving hidden brief fields and legacy content', async () => {
  const content = { ...initial, draftText: 'B', brief: { goal: 'Keep', topic: 'New' } };
  mocks.update.mockResolvedValue({
    ...content, id: 7, userId: 2, revision: 2, references: [], createdAt: new Date(), updatedAt: new Date(),
  });
  const response = await save({ expectedRevision: 1, working: { draftText: 'B', brief: { topic: 'New' } } });
  expect(response.status).toBe(200);
  expect(mocks.insert).toHaveBeenCalledWith({ data: [
    { ...initial, number: 1, draftId: 7, reason: 'initial' },
    { ...content, number: 2, draftId: 7, reason: 'checkpoint' },
  ] });
  expect(mocks.update.mock.calls[0][0].data).toEqual({ ...content, revision: { increment: 1 } });
});

it('rejects invalid or stale checkpoints without writing', async () => {
  for (const body of [null, {}, { expectedRevision: '1' }, { expectedRevision: 0 },
    { expectedRevision: 1, working: { draftText: 'x'.repeat(8001) } },
    { expectedRevision: 1, working: { status: 'published' } }]) {
    expect((await save(body)).status).toBe(400);
  }
  expect((await save({ expectedRevision: 2 })).status).toBe(409);
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});
