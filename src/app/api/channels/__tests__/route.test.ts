import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  add: vi.fn(),
  metrics: vi.fn(),
  overview: vi.fn(),
  resolveRequestNiche: vi.fn(),
  invalidate: vi.fn(),
  loggerError: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verify }));
vi.mock('@/lib/user-niches', () => ({
  parsePositiveNicheId: vi.fn(),
  resolveRequestNiche: mocks.resolveRequestNiche,
  resolveUserNicheContext: vi.fn(),
}));
vi.mock('@/lib/worker-client', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/worker-client')>();
  return { ...original, requestWorkerAddChannel: mocks.add };
});
vi.mock('@/lib/metrics', () => ({ calculateChannelMetrics: mocks.metrics, getOverviewStats: mocks.overview }));
vi.mock('@/lib/cache', () => ({ metricsCache: { invalidate: mocks.invalidate }, bestTimeCache: { invalidate: mocks.invalidate } }));
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.loggerError } }));
import { WorkerRequestError } from '@/lib/worker-client';
import { GET, POST } from '../route';

function request(input = '@example_channel') {
  return new NextRequest('http://localhost:4000/api/channels', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input, isMine: false }),
  });
}

describe('GET /api/channels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verify.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValue({ userId: 7, nicheId: 3, niche: { id: 3 } });
    mocks.overview.mockResolvedValue({ channels: [{ id: 10, title: 'Scoped' }] });
  });

  it('returns 401 when unauthorized', async () => {
    mocks.verify.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });

    const response = await GET(new NextRequest('http://localhost:4000/api/channels'));
    expect(response.status).toBe(401);
    expect(mocks.overview).not.toHaveBeenCalled();
  });

  it('returns user niche channels for USER and global channels for master ADMIN', async () => {
    const userRes = await GET(new NextRequest('http://localhost:4000/api/channels'));
    expect(userRes.status).toBe(200);
    expect(mocks.overview).toHaveBeenCalledWith(7, 3);
    expect(await userRes.json()).toEqual([{ id: 10, title: 'Scoped' }]);

    mocks.verify.mockResolvedValueOnce({ authorized: true, userId: null, role: 'ADMIN' });
    mocks.overview.mockResolvedValueOnce({ channels: [{ id: 1, title: 'Global' }] });
    const adminRes = await GET(new NextRequest('http://localhost:4000/api/channels'));
    expect(adminRes.status).toBe(200);
    expect(mocks.overview).toHaveBeenCalledWith(null, undefined);
    expect(await adminRes.json()).toEqual([{ id: 1, title: 'Global' }]);
  });

  it('returns safe 500 message without leaking error details', async () => {
    mocks.overview.mockRejectedValueOnce(new Error('SELECT * FROM secret_table -- internal schema detail'));
    const res = await GET(new NextRequest('http://localhost:4000/api/channels'));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'Внутренняя ошибка сервера' });
    expect(JSON.stringify(body)).not.toContain('SELECT');
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/channels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verify.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    mocks.add.mockResolvedValue(12);
    mocks.metrics.mockResolvedValue({ id: 12, title: 'Example' });
  });

  it('delegates Telegram work to worker and returns channel metrics', async () => {
    const response = await POST(request());
    expect(response.status).toBe(201);
    expect(mocks.add).toHaveBeenCalledWith('@example_channel', false);
    expect(mocks.metrics).toHaveBeenCalledWith(12);
    expect(await response.json()).toEqual({ id: 12, title: 'Example' });
  });

  it.each([
    [503, 'Worker недоступен'],
    [504, 'Превышено время ожидания ответа от worker'],
  ])('propagates worker failure %i', async (status, message) => {
    mocks.add.mockRejectedValue(new WorkerRequestError(status, message));
    const response = await POST(request());
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: message });
    expect(mocks.metrics).not.toHaveBeenCalled();
  });
});
