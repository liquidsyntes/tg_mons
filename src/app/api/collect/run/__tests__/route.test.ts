import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({ verify: vi.fn(), collect: vi.fn(), invalidateMetrics: vi.fn(), invalidateBestTime: vi.fn() }));
vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verify }));
vi.mock('@/lib/worker-client', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/worker-client')>();
  return { ...original, requestWorkerCollection: mocks.collect };
});
vi.mock('@/lib/cache', () => ({
  metricsCache: { invalidate: mocks.invalidateMetrics },
  bestTimeCache: { invalidate: mocks.invalidateBestTime },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
import { WorkerRequestError } from '@/lib/worker-client';
import { POST } from '../route';

const request = () => new NextRequest('http://localhost:4000/api/collect/run', { method: 'POST' });

describe('POST /api/collect/run', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verify.mockResolvedValue({ authorized: true, userId: 1, role: 'ADMIN' });
  });

  it.each([
    [409, 'Сбор уже выполняется'],
    [504, 'Превышено время ожидания ответа от worker'],
  ])('propagates worker failure %i without invalidating caches', async (status, message) => {
    mocks.collect.mockRejectedValue(new WorkerRequestError(status, message));
    const response = await POST(request());
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: message });
    expect(mocks.invalidateMetrics).not.toHaveBeenCalled();
    expect(mocks.invalidateBestTime).not.toHaveBeenCalled();
  });

  it('does not call worker without authorization', async () => {
    mocks.verify.mockResolvedValue({ authorized: false, response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }) });
    expect((await POST(request())).status).toBe(401);
    expect(mocks.collect).not.toHaveBeenCalled();
  });

  it('rejects USER without calling the worker or invalidating caches', async () => {
    mocks.verify.mockResolvedValue({ authorized: true, userId: 2, role: 'USER' });

    const response = await POST(request());

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Доступно только администратору' });
    expect(mocks.collect).not.toHaveBeenCalled();
    expect(mocks.invalidateMetrics).not.toHaveBeenCalled();
    expect(mocks.invalidateBestTime).not.toHaveBeenCalled();
  });

  it.each([1, null])('returns the worker result and invalidates caches for ADMIN (userId=%s)', async userId => {
    mocks.verify.mockResolvedValue({ authorized: true, userId, role: 'ADMIN' });
    const result = { totalChannels: 1, successCount: 1, errorCount: 0, totalPosts: 2, totalSnapshots: 1, durationMs: 100 };
    mocks.collect.mockResolvedValue(result);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect((await response.json()).result).toEqual(result);
    expect(mocks.invalidateMetrics).toHaveBeenCalledOnce();
    expect(mocks.invalidateBestTime).toHaveBeenCalledOnce();
  });
});
