import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { GET } from '../route';
const mocks = vi.hoisted(() => ({
  auth: vi.fn(), niche: vi.fn(), subscription: vi.fn(), channel: vi.fn(), latest: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.auth }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.niche }));
vi.mock('@/lib/prisma', () => ({ prisma: {
  channel: { findUnique: mocks.channel },
  userChannel: { findFirst: mocks.subscription },
  audienceDemographics: { findFirst: mocks.latest },
} }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
const request = (id: string) => GET(new NextRequest('http://localhost/api/stats/demographics/' + id), { params: Promise.resolve({ id }) });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
  mocks.channel.mockResolvedValue({ id: 1 });
});
describe('demographics API', () => {
  it.each(['0', '-1', '1abc', '1.5', '2147483648', '1e2'])('rejects invalid ID %s', async id => {
    expect((await request(id)).status).toBe(400);
    expect(mocks.channel).not.toHaveBeenCalled();
  });
  it('returns 404 for unknown channels', async () => {
    mocks.channel.mockResolvedValue(null);
    expect((await request('1')).status).toBe(404);
  });
  it('rejects unauthenticated requests before looking up the channel', async () => {
    mocks.auth.mockResolvedValue({ authorized: false, response: new NextResponse(null, { status: 401 }) });
    expect((await request('1')).status).toBe(401);
    expect(mocks.channel).not.toHaveBeenCalled();
    expect(mocks.latest).not.toHaveBeenCalled();
  });
  it('returns the saved snapshot for a channel in the user’s active niche', async () => {
    mocks.auth.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.niche.mockResolvedValue({ nicheId: 9 });
    mocks.subscription.mockResolvedValue({ channelId: 1 });
    const languages = [{ code: 'en', name: 'English', percent: 100 }];
    mocks.latest.mockResolvedValue({
      capturedAt: new Date('2026-09-16T00:00:00Z'), languageBreakdown: languages, notificationsEnabledPercent: null,
    });

    const response = await request('1');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ demographics: { languages } });
    expect(mocks.niche).toHaveBeenCalledWith(expect.any(NextRequest), 7);
    expect(mocks.subscription).toHaveBeenCalledWith({
      where: { userId: 7, nicheId: 9, channelId: 1 }, select: { channelId: true },
    });
    expect(mocks.latest).toHaveBeenCalledWith(expect.objectContaining({ where: { channelId: 1 } }));
  });
  it('does not read snapshots for a channel outside the active niche', async () => {
    mocks.auth.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.niche.mockResolvedValue({ nicheId: 9 });
    mocks.subscription.mockResolvedValue(null);
    expect((await request('1')).status).toBe(404);
    expect(mocks.channel).not.toHaveBeenCalled();
    expect(mocks.latest).not.toHaveBeenCalled();
  });
  it('does not fall back to global access when the user has no niche', async () => {
    mocks.auth.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.niche.mockResolvedValue({ nicheId: null });
    expect((await request('1')).status).toBe(404);
    expect(mocks.channel).not.toHaveBeenCalled();
    expect(mocks.subscription).not.toHaveBeenCalled();
    expect(mocks.latest).not.toHaveBeenCalled();
  });
  it('returns null for missing snapshots', async () => {
    mocks.latest.mockResolvedValue(null);
    expect(await (await request('1')).json()).toEqual({ demographics: null });
  });
  it('preserves the language contract and explicitly marks geography unsupported', async () => {
    const languages = [{ code: 'en', name: 'English', percent: 100 }];
    mocks.latest.mockResolvedValue({ capturedAt: new Date('2026-09-16T00:00:00Z'), languageBreakdown: languages, notificationsEnabledPercent: 24.5 });
    expect(await (await request('1')).json()).toEqual({ demographics: {
      capturedAt: '2026-09-16T00:00:00.000Z', languages, countries: null, geographyStatus: 'unsupported', notificationsEnabledPercent: 24.5,
    } });
  });
  it('returns null for notificationsEnabledPercent when not captured', async () => {
    const languages = [{ code: 'en', name: 'English', percent: 100 }];
    mocks.latest.mockResolvedValue({ capturedAt: new Date('2026-09-16T00:00:00Z'), languageBreakdown: languages, notificationsEnabledPercent: null });
    expect(await (await request('1')).json()).toEqual({ demographics: {
      capturedAt: '2026-09-16T00:00:00.000Z', languages, countries: null, geographyStatus: 'unsupported', notificationsEnabledPercent: null,
    } });
  });
  it('rejects corrupt stored data', async () => {
    mocks.latest.mockResolvedValue({ capturedAt: new Date(), languageBreakdown: { invalid: true } });
    expect((await request('1')).status).toBe(500);

    mocks.latest.mockResolvedValue({ capturedAt: new Date(), languageBreakdown: [{ code: 'en', name: 'English', percent: 100 }], notificationsEnabledPercent: 120 });
    expect((await request('1')).status).toBe(500);
  });
  it('does not expose database error details', async () => {
    mocks.latest.mockRejectedValue(new Error('private database connection'));
    const response = await request('1');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('private');
  });
});
