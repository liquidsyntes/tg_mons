import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
  nicheFindFirst: vi.fn(),
  userUpdate: vi.fn(),
}));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return { ...actual, verifyBearerToken: mocks.verifyBearerToken };
});

vi.mock('@/lib/prisma', () => ({
  prisma: {
    userNiche: { findFirst: mocks.nicheFindFirst },
    user: { update: mocks.userUpdate },
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { ACTIVE_NICHE_COOKIE_NAME } from '@/lib/user-niches';
import { POST } from '../route';

describe('POST /api/niches/[id]/activate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.nicheFindFirst.mockResolvedValue({
      id: 5,
      userId: 7,
      name: 'Кофейни',
      description: null,
      color: 'amber',
      defaultCpmCategory: 'business',
    });
    mocks.userUpdate.mockResolvedValue({});
  });

  it('activates owned niche and sets tgmon_niche cookie', async () => {
    const req = new NextRequest('http://localhost:4000/api/niches/5/activate', { method: 'POST' });
    const res = await POST(req, { params: Promise.resolve({ id: '5' }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      activeNicheId: 5,
      niche: { id: 5, name: 'Кофейни' },
    });
    expect(mocks.userUpdate).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { activeNicheId: 5 },
    });
    expect(res.headers.get('set-cookie')).toContain(`${ACTIVE_NICHE_COOKIE_NAME}=5`);
  });

  it('rejects invalid id and foreign niche', async () => {
    const bad = await POST(new NextRequest('http://localhost:4000/api/niches/abc/activate', { method: 'POST' }), {
      params: Promise.resolve({ id: 'abc' }),
    });
    expect(bad.status).toBe(400);

    mocks.nicheFindFirst.mockResolvedValueOnce(null);
    const missing = await POST(new NextRequest('http://localhost:4000/api/niches/99/activate', { method: 'POST' }), {
      params: Promise.resolve({ id: '99' }),
    });
    expect(missing.status).toBe(404);
  });
});
