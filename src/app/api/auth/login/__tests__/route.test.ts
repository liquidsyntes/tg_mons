import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../route';
import { resetLoginRateLimiter } from '../rate-limit';
import { SESSION_COOKIE_NAME } from '@/lib/auth';
import { ACTIVE_NICHE_COOKIE_NAME } from '@/lib/user-niches';

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  findAdmin: vi.fn(),
  verifyPassword: vi.fn(),
  isValidAccessKey: vi.fn(),
  claimOrphaned: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: mocks.findUser, findFirst: mocks.findAdmin } },
}));

vi.mock('@/lib/users', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/users')>(),
  claimOrphanedDataForAdmin: mocks.claimOrphaned,
}));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return {
    ...actual,
    verifyPassword: mocks.verifyPassword,
    isValidAccessKey: mocks.isValidAccessKey.mockImplementation(actual.isValidAccessKey),
  };
});

const baseUrl = 'http://localhost:4000/api/auth/login';
const masterKey = 'unit-test-access-key';
const admin = { id: 42, username: 'owner', role: 'ADMIN', accessStatus: 'ACTIVE', passwordHash: 'synthetic-hash' };

function request(body: Record<string, unknown>, headers?: HeadersInit): NextRequest {
  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has('Origin')) requestHeaders.set('Origin', 'http://localhost:4000');
  requestHeaders.set('Content-Type', 'application/json');
  return new NextRequest(baseUrl, {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify(body),
  });
}

describe('POST /api/auth/login', () => {
  beforeEach(() => {
    resetLoginRateLimiter();
    vi.clearAllMocks();
    vi.stubEnv('COLLECT_API_TOKEN', masterKey);
    mocks.findAdmin.mockResolvedValue(null);
    mocks.findUser.mockResolvedValue(admin);
    mocks.verifyPassword.mockImplementation((password: string) => password === 'good12');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('sets a signed HttpOnly v1 cookie without returning the access key when no admin exists', async () => {
    const response = await POST(request({ accessKey: masterKey }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=v1.`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=strict');
    expect(cookie).not.toContain(masterKey);
    expect(response.cookies.get(ACTIVE_NICHE_COOKIE_NAME)).toBeUndefined();
  });

  it.each([{ username: ' Owner ', password: 'good12' }, { accessKey: masterKey }])(
    'signs a v2 admin session and clears the niche cookie without claiming global records (%j)',
    async (credentials) => {
      mocks.findAdmin.mockResolvedValue({ id: admin.id });
      const response = await POST(request(credentials));

      expect(response.status).toBe(200);
      expect(response.cookies.get(SESSION_COOKIE_NAME)?.value).toMatch(/^v2\.42\.ADMIN\./);
      expect(response.cookies.get(ACTIVE_NICHE_COOKIE_NAME)).toMatchObject({ value: '', expires: new Date(0) });
      expect(mocks.claimOrphaned).not.toHaveBeenCalled();
    },
  );

  it('rejects the 11th password attempt before lookup or password verification and reopens at the window boundary', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const headers = { 'X-Real-IP': '198.51.100.4' };
    expect((await POST(request({ username: 'owner', password: 'wrong' }, headers))).status).toBe(401);
    vi.setSystemTime(start + 10 * 60 * 1000);
    for (let index = 0; index < 9; index++) {
      expect((await POST(request({ username: 'owner', password: 'wrong' }, headers))).status).toBe(401);
    }

    const blocked = await POST(request({ username: 'owner', password: 'good12' }, headers));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('300');
    expect(blocked.headers.get('Cache-Control')).toBe('no-store');
    expect(await blocked.json()).toEqual({ error: 'Слишком много попыток входа. Повторите позже.' });
    expect(mocks.findUser).toHaveBeenCalledTimes(10);
    expect(mocks.verifyPassword).toHaveBeenCalledTimes(10);

    vi.setSystemTime(start + 15 * 60 * 1000 - 1);
    expect((await POST(request({ username: 'owner', password: 'good12' }, headers))).headers.get('Retry-After')).toBe('1');
    vi.setSystemTime(start + 15 * 60 * 1000);
    expect((await POST(request({ username: 'owner', password: 'good12' }, headers))).status).toBe(200);
  });

  it('rate-limits different incorrect master keys together and isolates different IPs', async () => {
    for (let index = 0; index < 10; index++) {
      const response = await POST(request({ accessKey: `wrong-${index}` }));
      expect(response.status).toBe(401);
    }

    const blocked = await POST(request({ accessKey: masterKey }));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(mocks.isValidAccessKey).toHaveBeenCalledTimes(10);
    expect(mocks.findAdmin).not.toHaveBeenCalled();
    expect((await POST(request({ accessKey: masterKey }, { 'X-Forwarded-For': '2001:db8::1' }))).status).toBe(200);
  });

  it('shares an IP limit across logins and modes, using the proxy peer from the forwarding chain', async () => {
    mocks.findUser.mockResolvedValue(null);
    for (let index = 0; index < 10; index++) {
      const headers = { 'X-Forwarded-For': `192.0.2.${index}, 198.51.100.9` };
      const credentials = index % 2 === 0 ? { username: `user${index}`, password: 'wrong' } : { accessKey: 'wrong' };
      expect((await POST(request(credentials, headers))).status).toBe(401);
    }
    const headers = { 'X-Forwarded-For': '192.0.2.99, 198.51.100.9' };
    expect((await POST(request({ accessKey: masterKey }, headers))).status).toBe(429);
  });

  it('clears failures for the successful identity and keeps other failures on the same IP', async () => {
    for (let index = 0; index < 8; index++) {
      expect((await POST(request({ accessKey: 'wrong' }))).status).toBe(401);
    }
    expect((await POST(request({ username: 'owner', password: 'wrong' }))).status).toBe(401);
    expect((await POST(request({ username: ' OWNER ', password: 'good12' }))).status).toBe(200);

    expect((await POST(request({ username: 'owner', password: 'wrong' }))).status).toBe(401);
    expect((await POST(request({ username: 'owner', password: 'wrong' }))).status).toBe(401);
    expect((await POST(request({ accessKey: masterKey }))).status).toBe(429);
  });

  it('reserves attempts before asynchronous authentication and releases slots on internal errors', async () => {
    const failure = new Error('synthetic database failure');
    mocks.findUser.mockRejectedValue(failure);
    const requests = Array.from({ length: 11 }, () => POST(request({ username: 'owner', password: 'wrong' })));
    const results = await Promise.allSettled(requests);

    expect(results.filter((result) => result.status === 'fulfilled').map((result) => result.value.status)).toEqual([429]);
    expect(results.filter((result) => result.status === 'rejected').map((result) => result.reason)).toEqual(Array(10).fill(failure));
    expect(mocks.findUser).toHaveBeenCalledTimes(10);

    mocks.findUser.mockResolvedValue(admin);
    expect((await POST(request({ username: 'owner', password: 'good12' }))).status).toBe(200);
  });

  it('rejects a wrong key and a cross-origin login request', async () => {
    expect((await POST(request({ accessKey: 'wrong' }))).status).toBe(401);
    expect((await POST(request({ accessKey: masterKey }, { Origin: 'https://other.example' }))).status).toBe(403);
  });

  it('marks the cookie Secure behind an HTTPS proxy', async () => {
    const proxied = new NextRequest('http://web:4000/api/auth/login', {
      method: 'POST',
      headers: {
        Origin: 'https://tgmon.example',
        Host: 'web:4000',
        'X-Forwarded-Host': 'tgmon.example',
        'X-Forwarded-Proto': 'https',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ accessKey: masterKey }),
    });
    const response = await POST(proxied);
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain('Secure');
  });
});
