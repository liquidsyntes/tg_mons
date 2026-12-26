import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({ verify: vi.fn(), report: vi.fn(), log: vi.fn() }));
vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verify }));
vi.mock('@/lib/prisma', () => ({ prisma: { aiReport: { findUnique: mocks.report } } }));
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.log } }));

import { GET } from '../route';

const context = (id = '1') => ({ params: Promise.resolve({ id }) });
const request = (headers?: Record<string, string>) =>
  new NextRequest('http://localhost:4000/api/reports/1/export', { headers });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
  mocks.report.mockResolvedValue({
    id: 1, type: 'summary', userId: 7,
    channel: { title: '<img src=x onerror=alert(1)>' },
    content: JSON.stringify({ stats: [{ value: '<b>10</b>', label: 'Просмотры' }] }),
    createdAt: new Date('2026-10-18T12:00:00.000Z'),
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/reports/:id/export', () => {
  it('returns 401 when request authorization fails', async () => {
    mocks.verify.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });

    const response = await GET(request(), context());
    expect(response.status).toBe(401);
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it('returns a downloadable document with escaped report data', async () => {
    const response = await GET(request(), context());
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    expect(response.headers.get('Content-Disposition')).toContain('report_1_summary.html');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;b&gt;10&lt;/b&gt;');
    expect(html).not.toContain('<img');
  });

  it('exports a retained report without a channel only to its owner', async () => {
    mocks.report.mockResolvedValue({
      id: 1, type: 'summary', userId: 7, channelId: null, channel: null,
      content: JSON.stringify({ stats: [{ value: '42', label: 'Просмотры' }] }),
      createdAt: new Date('2026-10-18T12:00:00.000Z'),
    });
    const response = await GET(request(), context());
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Канал недоступен');
    expect(html).toContain('Просмотры');

    mocks.verify.mockResolvedValueOnce({ authorized: true, userId: 8, role: 'USER' });
    expect((await GET(request(), context())).status).toBe(404);
  });

  it('rejects null-owner reports, another users report, and persona reports for non-admin users', async () => {
    mocks.report.mockResolvedValueOnce({ id: 1, type: 'summary', userId: null });
    expect((await GET(request(), context())).status).toBe(404);
    mocks.report.mockResolvedValueOnce({ id: 1, type: 'summary', userId: 8 });
    expect((await GET(request(), context())).status).toBe(404);
    mocks.report.mockResolvedValueOnce({ id: 1, type: 'persona', userId: 7 });
    expect((await GET(request(), context())).status).toBe(404);
    expect(mocks.log).not.toHaveBeenCalled();
  });

  it('allows master ADMIN to export null-owner and persona reports', async () => {
    mocks.verify.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    mocks.report.mockResolvedValueOnce({
      id: 1, type: 'summary', userId: null, channel: null,
      content: JSON.stringify({ stats: [{ value: '10', label: 'Просмотры' }] }),
      createdAt: new Date('2026-10-18T12:00:00.000Z'),
    });
    expect((await GET(request(), context())).status).toBe(200);

    mocks.report.mockResolvedValueOnce({
      id: 2, type: 'persona', userId: null, channel: { title: 'Ch' },
      content: JSON.stringify({ archetype: 'Эксперт' }),
      createdAt: new Date('2026-10-18T12:00:00.000Z'),
    });
    expect((await GET(request(), context('2'))).status).toBe(200);
  });

  it('does not escalate duplicate session cookies to admin when exporting null-owner reports', async () => {
    vi.stubEnv('COLLECT_API_TOKEN', 'unit-test-access-key');
    const actualAuth = await vi.importActual<typeof import('@/lib/auth')>('@/lib/auth');
    mocks.verify.mockImplementation((req: NextRequest) => actualAuth.verifyBearerToken(req));
    const userCookie = await actualAuth.createSessionCookieValue({ userId: 7, role: 'USER' });
    const headers = {
      Cookie: `${actualAuth.SESSION_COOKIE_NAME}=invalid; ${actualAuth.SESSION_COOKIE_NAME}=${userCookie}`,
    };

    mocks.report.mockResolvedValueOnce({
      id: 1, type: 'summary', userId: null, channel: null,
      content: '{}', createdAt: new Date('2026-10-18T12:00:00.000Z'),
    });
    expect((await GET(request(headers), context())).status).toBe(404);

    mocks.report.mockResolvedValueOnce({
      id: 1, type: 'summary', userId: 7, channel: null,
      content: '{}', createdAt: new Date('2026-10-18T12:00:00.000Z'),
    });
    expect((await GET(request(headers), context())).status).toBe(200);
  });

  it('returns the existing format error for invalid JSON', async () => {
    mocks.report.mockResolvedValue({
      id: 1, type: 'summary', userId: 7, channel: null, content: '{', createdAt: new Date(),
    });
    const response = await GET(request(), context());
    expect(response.status).toBe(500);
    expect(response.headers.get('Content-Disposition')).toContain('error.html');
    expect(await response.text()).toContain('Ошибка формата');
  });

  it('returns a render error for invalid report structure', async () => {
    mocks.report.mockResolvedValue({
      id: 1, type: 'summary', userId: 7, channel: null,
      content: JSON.stringify({ stats: 'не список' }), createdAt: new Date(),
    });
    const response = await GET(request(), context());
    expect(response.status).toBe(500);
    expect(await response.text()).toContain('Ошибка генерации отчета');
    expect(mocks.log).toHaveBeenCalledOnce();
  });

  it('keeps a stored report type out of filename control characters', async () => {
    mocks.report.mockResolvedValue({
      id: 1, type: 'custom"\r\nname', userId: 7, channel: null,
      content: '{}', createdAt: new Date(),
    });
    const response = await GET(request(), context());
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toContain('report_1_custom___name.html');
    expect(response.headers.get('Content-Disposition')).not.toMatch(/[\r\n]/);
  });

  it.each(['missing', '0', '-1', '12abc', '9999999999999'])(
    'returns 400 for a malformed id (%s)',
    async (badId) => {
      const response = await GET(request(), context(badId));
      expect(response.status).toBe(400);
      expect(await response.text()).toBe('Invalid ID');
      expect(mocks.report).not.toHaveBeenCalled();
    },
  );
});
