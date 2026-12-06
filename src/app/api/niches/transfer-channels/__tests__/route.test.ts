import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  resolveRequestNiche: vi.fn(),
  resolveUserNicheContext: vi.fn(),
  transfer: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.auth }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/user-niches', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/user-niches')>()),
  resolveRequestNiche: mocks.resolveRequestNiche,
  resolveUserNicheContext: mocks.resolveUserNicheContext,
}));
vi.mock('@/lib/niche-channel-transfer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/niche-channel-transfer')>()),
  transferChannelsBetweenNiches: mocks.transfer,
}));

import { NicheChannelTransferError } from '@/lib/niche-channel-transfer';
import { POST } from '../route';

function makeRequest(body: unknown) {
  return new NextRequest('http://localhost:4000/api/niches/transfer-channels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('POST /api/niches/transfer-channels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValue({
      userId: 7,
      nicheId: 1,
      niche: { id: 1, userId: 7, name: 'Основная ниша' },
    });
    mocks.resolveUserNicheContext.mockResolvedValue({
      userId: 7,
      nicheId: 1,
      niche: { id: 1, userId: 7, name: 'Основная ниша' },
    });
    mocks.transfer.mockResolvedValue({
      mode: 'move',
      sourceNicheId: 1,
      targetNicheId: 2,
      targetNicheName: 'Кофейни',
      requestedCount: 2,
      movedCount: 2,
      copiedCount: 0,
      mergedIntoTargetCount: 0,
      alreadyInTargetCount: 0,
      demotedMineCount: 0,
    });
  });

  it('rejects unauthenticated callers and master sessions without userId', async () => {
    mocks.auth.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });
    expect((await POST(makeRequest({ channelIds: [1], targetNicheId: 2, mode: 'move' }))).status).toBe(401);

    mocks.auth.mockResolvedValueOnce({ authorized: true, userId: null, role: 'ADMIN' });
    expect((await POST(makeRequest({ channelIds: [1], targetNicheId: 2, mode: 'move' }))).status).toBe(400);
    expect(mocks.transfer).not.toHaveBeenCalled();
  });

  it('validates body, channelIds, targetNicheId and mode', async () => {
    expect((await POST(makeRequest('{invalid'))).status).toBe(400);
    expect((await POST(makeRequest({ channelIds: [], targetNicheId: 2, mode: 'move' }))).status).toBe(400);
    expect((await POST(makeRequest({ channelIds: [1], targetNicheId: 0, mode: 'move' }))).status).toBe(400);
    expect((await POST(makeRequest({ channelIds: [1], targetNicheId: 2, mode: 'invalid' }))).status).toBe(400);

    mocks.resolveRequestNiche.mockResolvedValueOnce({ userId: 7, nicheId: null, niche: null });
    expect((await POST(makeRequest({ channelIds: [1], targetNicheId: 2, mode: 'move' }))).status).toBe(400);
    expect(mocks.transfer).not.toHaveBeenCalled();
  });

  it('transfers channels using request niche or explicit sourceNicheId and maps domain errors', async () => {
    const res = await POST(makeRequest({ channelIds: [10, 20, 10], targetNicheId: 2, mode: 'move' }));
    expect(res.status).toBe(200);
    expect(mocks.transfer).toHaveBeenCalledWith({
      userId: 7,
      sourceNicheId: 1,
      targetNicheId: 2,
      channelIds: [10, 20],
      mode: 'move',
    });

    mocks.transfer.mockRejectedValueOnce(new NicheChannelTransferError(404, 'Целевая ниша не найдена'));
    const notFoundRes = await POST(
      makeRequest({ sourceNicheId: 1, channelIds: [10], targetNicheId: 99, mode: 'copy' }),
    );
    expect(notFoundRes.status).toBe(404);
    expect(await notFoundRes.json()).toEqual({ error: 'Целевая ниша не найдена' });
  });
});
