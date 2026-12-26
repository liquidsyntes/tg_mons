import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  findEvents: vi.fn(),
  userChannelsFindMany: vi.fn(),
  verifyBearerToken: vi.fn(),
  resolveRequestNiche: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    event: { findMany: mocks.findEvents },
    userChannel: { findMany: mocks.userChannelsFindMany },
  },
}));
vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verifyBearerToken }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveRequestNiche }));
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.loggerError } }));

import { GET } from '../route';

const req = () => new NextRequest('http://localhost:4000/api/events');

const digestMention = {
  id: 1,
  post: {
    messageId: 101n,
    text: '#дайджест\nКонцерт 12.10\nЛекция 15.10',
    channel: { title: 'Подборка', username: 'roundup_channel', tgId: 123n },
  },
};
const announcementMention = {
  id: 2,
  post: {
    messageId: 102n,
    text: 'Концерт 12.10 в 19:00. Приходите!',
    channel: { title: 'Организатор', username: 'event_channel', tgId: 456n },
  },
};

describe('GET /api/events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
    mocks.resolveRequestNiche.mockImplementation(async (_req: unknown, userId: number | null) => ({
      userId,
      nicheId: userId !== null ? 1 : null,
      niche: userId !== null ? { id: 1, userId, name: 'Основная ниша' } : null,
    }));
    mocks.userChannelsFindMany.mockResolvedValue([]);
  });

  it('returns 401 when unauthorized', async () => {
    mocks.verifyBearerToken.mockResolvedValueOnce({
      authorized: false,
      response: NextResponse.json({ error: 'Требуется вход' }, { status: 401 }),
    });

    const response = await GET(req());
    expect(response.status).toBe(401);
    expect(mocks.findEvents).not.toHaveBeenCalled();
  });

  it('hides digest-only cards and digest badges without deleting other announcements', async () => {
    mocks.findEvents.mockResolvedValue([
      { id: 1, title: 'Лекция из подборки', date: new Date('2026-10-12T00:00:00Z'), mentions: [digestMention] },
      { id: 2, title: 'Концерт', date: new Date('2026-10-12T00:00:00Z'), mentions: [digestMention, announcementMention] },
      { id: 3, title: 'Событие без связей', date: new Date('2026-10-13T00:00:00Z'), mentions: [] },
    ]);

    const response = await GET(req());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.findEvents).toHaveBeenCalledWith(expect.objectContaining({ where: { dismissedAt: null } }));
    expect(body.events.map((event: { id: number }) => event.id)).toEqual([2, 3]);
    expect(body.events[0].mentions).toHaveLength(1);
    expect(body.events[0].mentions[0].id).toBe(2);
    expect(body.events[0].mentions[0].post.messageId).toBe('102');
  });

  it('shows matching cards as one card with both source posts', async () => {
    const date = new Date('2026-10-17T00:00:00Z');
    mocks.findEvents.mockResolvedValue([
      { id: 1, title: 'Майстер-клас origami від Studio до весни', date, timeStr: '17:00 - 20:00', organizer: 'Studio', mentions: [{ ...announcementMention, postId: 11 }] },
      { id: 2, title: 'Останній origami до весни від Studio', date, timeStr: '17:00 - 20:00', organizer: 'Studio / Venue', mentions: [{ ...announcementMention, id: 3, postId: 12 }] },
    ]);

    const body = await (await GET(req())).json();

    expect(body.events).toHaveLength(1);
    expect(body.events[0].id).toBe(1);
    expect(body.events[0].mentions.map((mention: { postId: number }) => mention.postId)).toEqual([11, 12]);
  });

  it('uses an image from a merged announcement and omits image bytes from the response', async () => {
    const date = new Date('2026-10-17T00:00:00Z');
    mocks.findEvents.mockResolvedValue([
      { id: 1, title: 'Концерт', date, mentions: [{ ...announcementMention, postId: 11 }] },
      { id: 2, title: 'Концерт', date, mentions: [{ ...announcementMention, id: 3, postId: 12,
        post: { ...announcementMention.post, id: 12, image: { postId: 12 } } }] },
    ]);

    const body = await (await GET(req())).json();
    expect(body.events).toHaveLength(1);
    expect(body.events[0].imageUrl).toBe('/api/posts/12/image');
    expect(JSON.stringify(body)).not.toContain('data');
  });

  it('filters user events by channels belonging to the active niche', async () => {
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });
    mocks.resolveRequestNiche.mockResolvedValueOnce({ userId: 7, nicheId: 2, niche: { id: 2 } });
    mocks.userChannelsFindMany.mockResolvedValueOnce([{ channelId: 100 }]);
    mocks.findEvents.mockResolvedValueOnce([
      { id: 1, title: 'Niche 2 event', date: new Date('2026-10-17T00:00:00Z'), mentions: [{ ...announcementMention, postId: 11, post: { ...announcementMention.post, id: 11, channelId: 100 } }] },
      { id: 2, title: 'Niche 2 digest', date: new Date('2026-10-18T00:00:00Z'), mentions: [digestMention] },
    ]);

    const body = await (await GET(req())).json();
    expect(mocks.userChannelsFindMany).toHaveBeenCalledWith({
      where: { userId: 7, nicheId: 2, isActive: true },
      select: { channelId: true },
    });
    const mentionFilter = { post: { channelId: { in: [100] } } };
    expect(mocks.findEvents).toHaveBeenCalledWith(expect.objectContaining({
      where: { dismissedAt: null, dismissedByUsers: { none: { userId: 7 } }, mentions: { some: mentionFilter } },
      include: { mentions: expect.objectContaining({ where: mentionFilter }) },
    }));
    expect(body.events.map((e: { id: number }) => e.id)).toEqual([1]);
  });

  it('returns an empty calendar without loading events when the active niche has no channels', async () => {
    mocks.verifyBearerToken.mockResolvedValue({ authorized: true, userId: 7, role: 'USER' });

    expect(await (await GET(req())).json()).toEqual({ events: [] });
    expect(mocks.findEvents).not.toHaveBeenCalled();
  });

  it('returns safe 500 message without leaking error details', async () => {
    mocks.findEvents.mockRejectedValueOnce(new Error('SELECT * FROM secret_table -- internal schema detail'));
    const res = await GET(req());
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'Внутренняя ошибка сервера' });
    expect(JSON.stringify(body)).not.toContain('SELECT');
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
  });
});
