import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST } from '../route';

const lock = vi.hoisted(() => vi.fn());
const find = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', () => ({ verifyBearerToken: async () => ({ authorized: true, userId: 2 }) }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: async () => ({ nicheId: 3 }) }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn({
      $queryRaw: lock, postDraftVersion: { findFirst: find },
    }),
  },
}));

function restore(versionId: string, expectedRevision?: number) {
  return POST(new NextRequest('http://localhost/', {
    method: 'POST', body: JSON.stringify({ expectedRevision }),
  }), { params: Promise.resolve({ id: '7', versionId }) });
}

it('checks the revision before reading the version and requires the same draft', async () => {
  expect((await restore('1.5', 1)).status).toBe(400);
  expect((await restore('3')).status).toBe(400);
  expect(lock).not.toHaveBeenCalled();
  lock.mockResolvedValue([{ revision: 2, brief: {}, draftText: 'A', title: null, targetFormat: 'media' }]);
  expect((await restore('3', 1)).status).toBe(409);
  expect(find).not.toHaveBeenCalled();
  find.mockResolvedValue(null);
  expect((await restore('3', 2)).status).toBe(404);
  expect(find).toHaveBeenCalledWith({ where: { id: 3, draftId: 7 } });
});
