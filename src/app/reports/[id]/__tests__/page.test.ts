import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionCookieValue, SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from '@/lib/auth';

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  reportFindUnique: vi.fn(),
  findUserMyChannel: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: mocks.cookies }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/lib/prisma', () => ({
  prisma: { aiReport: { findUnique: mocks.reportFindUnique } },
}));
vi.mock('@/lib/user-channels', () => ({ findUserMyChannel: mocks.findUserMyChannel }));
vi.mock('@/components/Header', () => ({ Header: () => null }));
vi.mock('@/components/AISummaryReport', () => ({ AISummaryReport: () => null }));
vi.mock('@/components/AICompareReport', () => ({ AICompareReport: () => null }));
vi.mock('@/components/AIReportEvolution', () => ({ AIReportEvolution: () => null }));
vi.mock('@/components/AIActionPlan', () => ({ AIActionPlan: () => null }));
vi.mock('@/components/AITrendReport', () => ({ AITrendReport: () => null }));
vi.mock('@/components/AIAudienceReport', () => ({ AIAudienceReport: () => null }));
vi.mock('@/components/AIContentGapReport', () => ({ AIContentGapReport: () => null }));
vi.mock('@/components/AIMetricsExplainerReport', () => ({ AIMetricsExplainerReport: () => null }));
vi.mock('@/components/channel/AIPersonaReport', () => ({ AIPersonaReport: () => null }));
vi.mock('@/components/AIPostAnalysisReport', () => ({ AIPostAnalysisReport: () => null }));
vi.mock('@/components/GenerateActionPlanButton', () => ({ GenerateActionPlanButton: () => null }));

import ReportDetailPage from '../page';

function mockSessionCookie(value: string | undefined) {
  mocks.cookies.mockResolvedValue({
    get: (name: string) => (name === SESSION_COOKIE_NAME && value !== undefined ? { value } : undefined),
  });
}

describe('ReportDetailPage access isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('COLLECT_API_TOKEN', 'unit-test-access-key');
    mocks.findUserMyChannel.mockResolvedValue(null);
    mocks.reportFindUnique.mockResolvedValue({
      id: 1,
      type: 'summary',
      userId: 7,
      nicheId: 1,
      channelId: 5,
      content: JSON.stringify({ summary: 'ok' }),
      createdAt: new Date('2026-10-18T12:00:00.000Z'),
      channel: { title: 'Tech' },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('calls notFound when session cookie is missing, invalid, or expired', async () => {
    mockSessionCookie(undefined);
    await expect(ReportDetailPage({ params: Promise.resolve({ id: '1' }) })).rejects.toThrow('NEXT_NOT_FOUND');

    mockSessionCookie('invalid.cookie');
    await expect(ReportDetailPage({ params: Promise.resolve({ id: '1' }) })).rejects.toThrow('NEXT_NOT_FOUND');

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-16T12:00:00.000Z'));
    const expired = await createSessionCookieValue({ userId: 7, role: 'USER' });
    vi.advanceTimersByTime(SESSION_MAX_AGE_SECONDS * 1000 + 1);
    mockSessionCookie(expired);
    await expect(ReportDetailPage({ params: Promise.resolve({ id: '1' }) })).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mocks.reportFindUnique).not.toHaveBeenCalled();
  });

  it('calls notFound when USER requests null-owner, foreign, or persona report', async () => {
    const userCookie = await createSessionCookieValue({ userId: 7, role: 'USER' });
    mockSessionCookie(userCookie);

    mocks.reportFindUnique.mockResolvedValueOnce({
      id: 1, type: 'summary', userId: null, nicheId: null, channelId: null,
      content: '{}', createdAt: new Date('2026-10-18T12:00:00.000Z'), channel: null,
    });
    await expect(ReportDetailPage({ params: Promise.resolve({ id: '1' }) })).rejects.toThrow('NEXT_NOT_FOUND');

    mocks.reportFindUnique.mockResolvedValueOnce({
      id: 2, type: 'summary', userId: 8, nicheId: 2, channelId: null,
      content: '{}', createdAt: new Date('2026-10-18T12:00:00.000Z'), channel: null,
    });
    await expect(ReportDetailPage({ params: Promise.resolve({ id: '2' }) })).rejects.toThrow('NEXT_NOT_FOUND');

    mocks.reportFindUnique.mockResolvedValueOnce({
      id: 3, type: 'persona', userId: 7, nicheId: 1, channelId: 5,
      content: '{}', createdAt: new Date('2026-10-18T12:00:00.000Z'), channel: { title: 'Tech' },
    });
    await expect(ReportDetailPage({ params: Promise.resolve({ id: '3' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders report for its owner and allows master ADMIN to view null-owner and persona reports', async () => {
    const userCookie = await createSessionCookieValue({ userId: 7, role: 'USER' });
    mockSessionCookie(userCookie);
    await expect(ReportDetailPage({ params: Promise.resolve({ id: '1' }) })).resolves.toBeTruthy();

    const masterCookie = await createSessionCookieValue();
    mockSessionCookie(masterCookie);
    mocks.reportFindUnique.mockResolvedValueOnce({
      id: 4, type: 'persona', userId: null, nicheId: null, channelId: 5,
      content: '{}', createdAt: new Date('2026-10-18T12:00:00.000Z'), channel: { title: 'Tech' },
    });
    await expect(ReportDetailPage({ params: Promise.resolve({ id: '4' }) })).resolves.toBeTruthy();
    expect(mocks.notFound).not.toHaveBeenCalled();
  });
});
