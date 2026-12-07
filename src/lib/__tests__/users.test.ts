import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionCookieValue, SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from '../auth';

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: mocks.cookies }));
vi.mock('../prisma', () => ({ prisma: {} }));
vi.mock('../user-niches', () => ({ ensureDefaultNicheForUser: vi.fn() }));

import { getActiveSession } from '../users';

describe('getActiveSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('COLLECT_API_TOKEN', 'unit-test-access-key');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('returns null when cookie is missing, invalid, expired, or cookies() throws', async () => {
    mocks.cookies.mockResolvedValueOnce({ get: () => undefined });
    expect(await getActiveSession()).toBeNull();

    mocks.cookies.mockResolvedValueOnce({ get: () => ({ value: 'tampered.cookie' }) });
    expect(await getActiveSession()).toBeNull();

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-16T12:00:00.000Z'));
    const expired = await createSessionCookieValue({ userId: 15, role: 'USER' });
    vi.advanceTimersByTime(SESSION_MAX_AGE_SECONDS * 1000 + 1);
    mocks.cookies.mockResolvedValueOnce({ get: (name: string) => (name === SESSION_COOKIE_NAME ? { value: expired } : undefined) });
    expect(await getActiveSession()).toBeNull();

    mocks.cookies.mockRejectedValueOnce(new Error('headers unavailable'));
    expect(await getActiveSession()).toBeNull();
  });

  it('returns verified identity only for valid signed v2 user or v1 master cookies', async () => {
    const userCookie = await createSessionCookieValue({ userId: 15, role: 'USER' });
    mocks.cookies.mockResolvedValueOnce({ get: (name: string) => (name === SESSION_COOKIE_NAME ? { value: userCookie } : undefined) });
    expect(await getActiveSession()).toEqual({ userId: 15, role: 'USER' });

    const masterCookie = await createSessionCookieValue();
    mocks.cookies.mockResolvedValueOnce({ get: (name: string) => (name === SESSION_COOKIE_NAME ? { value: masterCookie } : undefined) });
    expect(await getActiveSession()).toEqual({ userId: null, role: 'ADMIN' });
  });
});
