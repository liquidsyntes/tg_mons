import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  channelFindUnique: vi.fn(),
  userChannelFindUnique: vi.fn(),
  userChannelUpdate: vi.fn(),
  userChannelUpdateMany: vi.fn(),
  userChannelCount: vi.fn(),
  channelUpdate: vi.fn(),
  channelDelete: vi.fn(),
  userChannelDelete: vi.fn(),
  transaction: vi.fn(),
  metrics: vi.fn(),
  invalidate: vi.fn(),
  resolveRequestNiche: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  verifyBearerToken: mocks.verify,
}));
vi.mock('@/lib/user-niches', () => ({
  resolveRequestNiche: mocks.resolveRequestNiche,
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    channel: {
      findUnique: mocks.channelFindUnique,
      delete: mocks.channelDelete,
      update: mocks.channelUpdate,
    },
    userChannel: {
      findUnique: mocks.userChannelFindUnique,
      update: mocks.userChannelUpdate,
      updateMany: mocks.userChannelUpdateMany,
      count: mocks.userChannelCount,
    },
    $transaction: mocks.transaction,
  },
}));
vi.mock('@/lib/metrics', () => ({
  calculateChannelMetrics: mocks.metrics,
}));
vi.mock('@/lib/cache', () => ({
  metricsCache: { invalidate: mocks.invalidate },
  bestTimeCache: { invalidate: mocks.invalidate },
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn() },
}));

import { DELETE, GET, PATCH } from '../route';

function makePatchRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost:4000/api/channels/7', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('PATCH and DELETE /api/channels/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verify.mockResolvedValue({ authorized: true, userId: 3, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValue({ userId: 3, nicheId: 11, niche: { id: 11 } });
    mocks.channelFindUnique.mockResolvedValue({ id: 7, title: 'Tech', isActive: true });
    mocks.userChannelFindUnique.mockResolvedValue({
      id: 15,
      userId: 3,
      nicheId: 11,
      channelId: 7,
      tags: [],
    });
    mocks.transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        $queryRaw: vi.fn(),
        userChannel: {
          delete: mocks.userChannelDelete,
          update: mocks.userChannelUpdate,
          updateMany: mocks.userChannelUpdateMany,
          count: mocks.userChannelCount,
        },
        channel: {
          delete: mocks.channelDelete,
          update: mocks.channelUpdate,
        },
      })
    );
    mocks.metrics.mockResolvedValue({
      id: 7,
      title: 'Tech',
      tags: ['Конкуренты', 'AI'],
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function remove(permanent = true) {
    return DELETE(
      new NextRequest(`http://localhost:4000/api/channels/7?permanent=${permanent}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: '7' }) },
    );
  }

  it.each([0, 1])('removes only the current niche subscription with %i active subscriptions left', async count => {
    mocks.userChannelCount.mockResolvedValue(count);
    const response = await remove();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, message: 'Канал удален из текущей ниши' });
    expect(mocks.userChannelDelete).toHaveBeenCalledWith({
      where: { nicheId_channelId: { nicheId: 11, channelId: 7 } },
    });
    expect(mocks.userChannelCount).toHaveBeenCalledExactlyOnceWith({ where: { channelId: 7, isActive: true } });
    expect(mocks.channelDelete).not.toHaveBeenCalled();
    if (count === 0) {
      expect(mocks.channelUpdate).toHaveBeenCalledWith({ where: { id: 7 }, data: { isActive: false } });
    } else {
      expect(mocks.channelUpdate).not.toHaveBeenCalled();
    }
    expect(mocks.invalidate).toHaveBeenCalledTimes(2);
  });

  it('refuses to remove a subscription owned by another user', async () => {
    mocks.userChannelFindUnique.mockResolvedValueOnce({ userId: 9 });
    expect((await remove()).status).toBe(404);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.channelDelete).not.toHaveBeenCalled();
  });

  it('keeps the subscription when only disabling monitoring', async () => {
    mocks.userChannelCount.mockResolvedValue(0);
    expect((await remove(false)).status).toBe(200);
    expect(mocks.userChannelUpdate).toHaveBeenCalledWith({
      where: { nicheId_channelId: { nicheId: 11, channelId: 7 } }, data: { isActive: false },
    });
    expect(mocks.userChannelDelete).not.toHaveBeenCalled();
    expect(mocks.channelDelete).not.toHaveBeenCalled();
  });

  it('allows physical deletion only in the system context', async () => {
    mocks.verify.mockResolvedValueOnce({ authorized: true, userId: null, role: 'ADMIN' });
    expect((await remove()).status).toBe(200);
    expect(mocks.channelDelete).toHaveBeenCalledWith({ where: { id: 7 } });
    expect(mocks.userChannelDelete).not.toHaveBeenCalled();
  });

  it('normalizes and saves user channel tags', async () => {
    const response = await PATCH(
      makePatchRequest({ tags: ['  Конкуренты ', 'конкуренты', 'AI', ''] }),
      { params: Promise.resolve({ id: '7' }) }
    );
    expect(response.status).toBe(200);
    expect(mocks.userChannelUpdate).toHaveBeenCalledWith({
      where: { nicheId_channelId: { nicheId: 11, channelId: 7 } },
      data: { tags: ['Конкуренты', 'AI'] },
    });
    const json = await response.json();
    expect(json.tags).toEqual(['Конкуренты', 'AI']);
  });

  it('returns 400 when tags format is invalid or exceeds limits', async () => {
    const resNonArray = await PATCH(
      makePatchRequest({ tags: 'invalid' }),
      { params: Promise.resolve({ id: '7' }) }
    );
    expect(resNonArray.status).toBe(400);

    const tooMany = Array.from({ length: 11 }, (_, i) => `tag-${i}`);
    const resTooMany = await PATCH(
      makePatchRequest({ tags: tooMany }),
      { params: Promise.resolve({ id: '7' }) }
    );
    expect(resTooMany.status).toBe(400);
    expect(mocks.userChannelUpdate).not.toHaveBeenCalled();
  });

  it('returns 400 when updating personal tags without userId (master key session)', async () => {
    mocks.verify.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    const response = await PATCH(
      makePatchRequest({ tags: ['VIP'] }),
      { params: Promise.resolve({ id: '7' }) }
    );
    expect(response.status).toBe(400);
  });

  it('assigns my channel only inside the current niche', async () => {
    const response = await PATCH(
      makePatchRequest({ isMine: true }),
      { params: Promise.resolve({ id: '7' }) }
    );
    expect(response.status).toBe(200);
    expect(mocks.userChannelUpdateMany).toHaveBeenCalledWith({
      where: { nicheId: 11, isMine: true }, data: { isMine: false },
    });
    expect(mocks.userChannelUpdate).toHaveBeenCalledWith({
      where: { nicheId_channelId: { nicheId: 11, channelId: 7 } },
      data: { isMine: true },
    });
  });
});

describe('GET /api/channels/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verify.mockResolvedValue({ authorized: true, userId: 3, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValue({ userId: 3, nicheId: 11, niche: { id: 11 } });
    mocks.metrics.mockResolvedValue({ id: 7, title: 'Tech' });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns 401 when unauthorized', async () => {
    mocks.verify.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });

    const res = await GET(new NextRequest('http://localhost:4000/api/channels/7'), {
      params: Promise.resolve({ id: '7' }),
    });
    expect(res.status).toBe(401);
    expect(mocks.metrics).not.toHaveBeenCalled();
  });

  it('keeps duplicate session cookie scoped to user without escalating to global admin', async () => {
    vi.stubEnv('COLLECT_API_TOKEN', 'unit-test-access-key');
    const actualAuth = await vi.importActual<typeof import('@/lib/auth')>('@/lib/auth');
    mocks.verify.mockImplementationOnce((req: NextRequest) => actualAuth.verifyBearerToken(req));
    const userCookie = await actualAuth.createSessionCookieValue({ userId: 3, role: 'USER' });

    const res = await GET(
      new NextRequest('http://localhost:4000/api/channels/7', {
        headers: {
          Cookie: `${actualAuth.SESSION_COOKIE_NAME}=invalid; ${actualAuth.SESSION_COOKIE_NAME}=${userCookie}`,
        },
      }),
      { params: Promise.resolve({ id: '7' }) }
    );
    expect(res.status).toBe(200);
    expect(mocks.metrics).toHaveBeenCalledWith(7, expect.any(Date), 3, 11);
  });

  it('allows master ADMIN global access', async () => {
    mocks.verify.mockResolvedValueOnce({ authorized: true, userId: null, role: 'ADMIN' });
    const res = await GET(new NextRequest('http://localhost:4000/api/channels/7'), {
      params: Promise.resolve({ id: '7' }),
    });
    expect(res.status).toBe(200);
    expect(mocks.metrics).toHaveBeenCalledWith(7);
  });
});
