vi.mock('@/lib/ai-operations/route', () => ({ withAiOperation: (_kind: string, handler: unknown) => handler }));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), resolveNiche: vi.fn(), channel: vi.fn(), targetSub: vi.fn(), myChannel: vi.fn(), globalMyChannel: vi.fn(),
  posts: vi.fn(), ai: vi.fn(), save: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.auth }));
vi.mock('@/lib/user-niches', () => ({ resolveRequestNiche: mocks.resolveNiche }));
vi.mock('@/lib/prisma', () => ({ prisma: {
  channel: { findUnique: mocks.channel, findFirst: mocks.globalMyChannel },
  userChannel: { findFirst: mocks.myChannel, findUnique: mocks.targetSub },
  post: { findMany: mocks.posts },
} }));
vi.mock('@/lib/openrouter', () => ({ callOpenRouter: mocks.ai }));
vi.mock('@/lib/ai-reports', () => ({
  formatTimestampedPosts: (posts: Array<{ text: string }>) => posts.map(post => post.text).join('\n'),
  handleAiRouteError: vi.fn(), saveAiReport: mocks.save,
}));

import { POST } from '../route';

function request(body: unknown = { channelId: 2 }) {
  return new NextRequest('http://localhost:4000/api/ai/compare', {
    method: 'POST', body: JSON.stringify(body),
  });
}

describe('POST /api/ai/compare channel selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveNiche.mockImplementation(async (_req: unknown, userId: number | null) => ({
      userId,
      nicheId: userId !== null ? 1 : null,
      niche: userId !== null ? { id: 1, userId, name: 'Основная ниша' } : null,
    }));
    mocks.channel.mockResolvedValue({ id: 2, title: 'Конкурент' });
    mocks.targetSub.mockResolvedValue({
      userId: 7, nicheId: 1, channelId: 2, isMine: false, isFavorite: false, niche: 'tech', isActive: true,
    });
    mocks.myChannel.mockResolvedValue({
      channelId: 1, isMine: true, niche: 'tech', isActive: true,
      channel: { id: 1, title: 'Мой персональный канал', isActive: true },
    });
    mocks.globalMyChannel.mockResolvedValue({ id: 3, title: 'Глобальный канал', isMine: true });
    mocks.posts.mockResolvedValue([{ publishedAt: new Date(), text: 'Текст публикации' }]);
    mocks.ai.mockResolvedValue('{}');
  });

  it('uses the current user My Channel in the selected niche and post query', async () => {
    mocks.auth.mockResolvedValue({ authorized: true, userId: 7 });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mocks.myChannel).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 7, isMine: true, nicheId: 1 } }));
    expect(mocks.posts).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ channelId: 1 }) }));
    expect(mocks.ai.mock.calls[0][0]).toContain('Мой персональный канал');
    expect(mocks.globalMyChannel).not.toHaveBeenCalled();
    expect(mocks.save).toHaveBeenCalledWith(2, 'compare', '{}', 7, 1);
  });

  it('returns 404 when target channel is not in the active niche', async () => {
    mocks.auth.mockResolvedValue({ authorized: true, userId: 7 });
    mocks.targetSub.mockResolvedValueOnce(null);
    const response = await POST(request());
    expect(response.status).toBe(404);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it.each([{ channelId: 2, days: 0 }, { channelId: 2, days: 91 }, { channelId: true }])(
    'rejects invalid input %j before looking up channels', async (body) => {
      mocks.auth.mockResolvedValue({ authorized: true, userId: 7 });
      expect((await POST(request(body))).status).toBe(400);
      expect(mocks.targetSub).not.toHaveBeenCalled();
      expect(mocks.posts).not.toHaveBeenCalled();
      expect(mocks.ai).not.toHaveBeenCalled();
    },
  );

  it('uses the global My Channel in a master session', async () => {
    mocks.auth.mockResolvedValue({ authorized: true, userId: null });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mocks.globalMyChannel).toHaveBeenCalledWith({ where: { isMine: true } });
    expect(mocks.myChannel).not.toHaveBeenCalled();
    expect(mocks.ai.mock.calls[0][0]).toContain('Глобальный канал');
    expect(mocks.save).toHaveBeenCalledWith(2, 'compare', '{}', null, null);
  });
});
