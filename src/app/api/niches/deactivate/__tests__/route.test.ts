import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyBearerToken: vi.fn(),
}));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return { ...actual, verifyBearerToken: mocks.verifyBearerToken };
});

import { ACTIVE_NICHE_COOKIE_NAME } from '@/lib/user-niches';
import { POST } from '../route';

describe('POST /api/niches/deactivate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
  });

  it('clears active niche cookie without terminating session', async () => {
    const req = new NextRequest('http://localhost:4000/api/niches/deactivate', { method: 'POST' });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(res.headers.get('set-cookie')).toContain(`${ACTIVE_NICHE_COOKIE_NAME}=;`);
  });
});
