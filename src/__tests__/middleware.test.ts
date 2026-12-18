import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const findSessionUser = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: findSessionUser } } }));
import { middleware, config as middlewareConfig } from '../middleware';
import { createSessionCookieValue, SESSION_COOKIE_NAME } from '../lib/auth';
import { ACTIVE_NICHE_COOKIE_NAME } from '../lib/user-niches';

describe('middleware access boundary', () => {
  beforeEach(() => {
    vi.stubEnv('COLLECT_API_TOKEN', 'unit-test-access-key');
    findSessionUser.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('redirects pages and blocks API mutations without credentials', async () => {
    expect(middlewareConfig.matcher).toContain('/niches');
    expect(middlewareConfig.matcher).toContain('/studio');
    const studio = await middleware(new NextRequest('http://localhost:4000/studio?id=4'));
    expect(studio.headers.get('location')).toBe('http://localhost:4000/login');
    expect(middlewareConfig.matcher).toContain('/help');
    expect(middlewareConfig.matcher).toContain('/help/:path*');

    const page = await middleware(new NextRequest('http://localhost:4000/reports'));
    expect(page.status).toBe(307);
    expect(page.headers.get('location')).toBe('http://localhost:4000/login');

    const helpPage = await middleware(new NextRequest('http://localhost:4000/help'));
    expect(helpPage.status).toBe(307);
    expect(helpPage.headers.get('location')).toBe('http://localhost:4000/login');

    const api = await middleware(new NextRequest('http://localhost:4000/api/channels', { method: 'POST' }));
    expect(api.status).toBe(401);
    expect(api.headers.get('authorization')).toBeNull();
  });

  it('keeps health and login public while accepting a browser session for UI mutations', async () => {
    expect((await middleware(new NextRequest('http://localhost:4000/api/health'))).status).toBe(200);
    expect((await middleware(new NextRequest('http://localhost:4000/api/auth/login', { method: 'POST' }))).status).toBe(200);

    const cookie = await createSessionCookieValue();
    const response = await middleware(new NextRequest('http://localhost:4000/api/settings', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookie}`, Origin: 'http://localhost:4000' },
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('accepts the browser session for every UI mutation route', async () => {
    const cookie = await createSessionCookieValue();
    const routes = [
      ['POST', '/api/channels'],
      ['PATCH', '/api/channels/1'],
      ['DELETE', '/api/channels/1'],
      ['PUT', '/api/channels/1/favorite'],
      ['POST', '/api/collect/run'],
      ['POST', '/api/settings'],
      ['POST', '/api/events/scan'],
      ['PATCH', '/api/events/1/dismiss'],
      ['DELETE', '/api/reports/1'],
      ...['summary', 'super-report', 'compare', 'audience', 'persona', 'trends', 'action-plan', 'compare-reports', 'content-gap']
        .map(name => ['POST', `/api/ai/${name}`]),
    ];
    for (const [method, path] of routes) {
      const response = await middleware(new NextRequest(`http://localhost:4000${path}`, {
        method,
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookie}`, Origin: 'http://localhost:4000' },
      }));
      expect(response.status, `${method} ${path}`).toBe(200);
    }
  });

  it('accepts worker Bearer requests and rejects cross-origin cookie mutations', async () => {
    const worker = await middleware(new NextRequest('http://localhost:4000/api/internal/invalidate-cache', {
      method: 'POST',
      headers: { Authorization: 'Bearer unit-test-access-key' },
    }));
    expect(worker.status).toBe(200);

    const cookie = await createSessionCookieValue();
    const internalWithCookie = await middleware(new NextRequest('http://localhost:4000/api/internal/invalidate-cache', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookie}`, Origin: 'http://localhost:4000' },
    }));
    expect(internalWithCookie.status).toBe(401);
    const crossOrigin = await middleware(new NextRequest('http://localhost:4000/api/events/scan', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookie}`, Origin: 'https://other.example' },
    }));
    expect(crossOrigin.status).toBe(403);
  });

  it('keeps pending users out of the app and revokes blocked sessions immediately', async () => {
    const cookie = await createSessionCookieValue({ userId: 7, role: 'USER' });
    const headers = { Cookie: `${SESSION_COOKIE_NAME}=${cookie}` };
    findSessionUser.mockResolvedValue({ role: 'USER', accessStatus: 'PENDING' });
    expect((await middleware(new NextRequest('http://localhost:4000/api/channels', { headers }))).status).toBe(403);
    expect((await middleware(new NextRequest('http://localhost:4000/', { headers }))).headers.get('location'))
      .toBe('http://localhost:4000/pending');
    expect((await middleware(new NextRequest('http://localhost:4000/pending', { headers }))).status).toBe(200);

    findSessionUser.mockResolvedValue({ role: 'USER', accessStatus: 'ACTIVE' });
    expect((await middleware(new NextRequest('http://localhost:4000/api/channels', { headers }))).status).toBe(200);
    const rootWithoutNiche = await middleware(new NextRequest('http://localhost:4000/', { headers }));
    expect(rootWithoutNiche.status).toBe(307);
    expect(rootWithoutNiche.headers.get('location')).toBe('http://localhost:4000/niches');

    const rootWithNiche = await middleware(new NextRequest('http://localhost:4000/', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookie}; ${ACTIVE_NICHE_COOKIE_NAME}=4` },
    }));
    expect(rootWithNiche.status).toBe(200);

    const pendingRedirect = await middleware(new NextRequest('http://localhost:4000/pending', { headers }));
    expect(pendingRedirect.status).toBe(307);
    expect(pendingRedirect.headers.get('location')).toBe('http://localhost:4000/niches');

    findSessionUser.mockResolvedValue({ role: 'USER', accessStatus: 'BLOCKED' });
    const blocked = await middleware(new NextRequest('http://localhost:4000/api/channels', { headers }));
    expect(blocked.status).toBe(403);
    expect(blocked.headers.get('set-cookie')).toContain(`${SESSION_COOKIE_NAME}=`);
  });

  it('handles duplicate session cookies consistently without escalating user privileges', async () => {
    const cookie = await createSessionCookieValue({ userId: 7, role: 'USER' });
    findSessionUser.mockResolvedValue({ role: 'USER', accessStatus: 'ACTIVE' });

    const invalidFirst = `${SESSION_COOKIE_NAME}=invalid; ${SESSION_COOKIE_NAME}=${cookie}`;
    const allowed = await middleware(new NextRequest('http://localhost:4000/api/channels', {
      headers: { Cookie: invalidFirst },
    }));
    expect(allowed.status).toBe(200);
    expect(findSessionUser).toHaveBeenCalledWith({
      where: { id: 7 },
      select: { role: true, accessStatus: true },
    });

    findSessionUser.mockClear();
    const invalidLast = `${SESSION_COOKIE_NAME}=${cookie}; ${SESSION_COOKIE_NAME}=invalid`;
    const apiRejected = await middleware(new NextRequest('http://localhost:4000/api/channels', {
      headers: { Cookie: invalidLast },
    }));
    expect(apiRejected.status).toBe(401);

    const pageRejected = await middleware(new NextRequest('http://localhost:4000/reports', {
      headers: { Cookie: invalidLast },
    }));
    expect(pageRejected.status).toBe(307);
    expect(pageRejected.headers.get('location')).toBe('http://localhost:4000/login');
    expect(findSessionUser).not.toHaveBeenCalled();
  });
});
