import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFindUserMyChannel = vi.hoisted(() => vi.fn());
const mockPostFindMany = vi.hoisted(() => vi.fn());
const mockSnapshotFindFirst = vi.hoisted(() => vi.fn());

vi.mock('../user-channels', () => ({
  findUserMyChannel: mockFindUserMyChannel,
}));

vi.mock('../prisma', () => ({
  prisma: {
    post: { findMany: mockPostFindMany },
    snapshot: { findFirst: mockSnapshotFindFirst },
  },
}));

import { formatVoiceProfileForPrompt, loadMyChannelVoiceProfile } from '../my-channel-voice';

describe('my-channel-voice', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns null when user has no My Channel configured in the niche', async () => {
    mockFindUserMyChannel.mockResolvedValue(null);
    const result = await loadMyChannelVoiceProfile(7, new Date('2026-12-01T12:00:00Z'), 60, 4);
    expect(mockFindUserMyChannel).toHaveBeenCalledWith(7, 4);
    expect(result).toBeNull();
    expect(formatVoiceProfileForPrompt(result)).toContain('не настроен');
  });

  it('handles channel with zero organic posts safely', async () => {
    mockFindUserMyChannel.mockResolvedValue({ id: 5, title: 'Мой блог', username: 'myblog' });
    mockPostFindMany.mockResolvedValue([]);
    mockSnapshotFindFirst.mockResolvedValue({ membersCount: 1200 });

    const profile = await loadMyChannelVoiceProfile(7, new Date('2026-12-01T12:00:00Z'));
    expect(profile).not.toBeNull();
    expect(profile?.sampleSize).toBe(0);
    expect(profile?.medianLength).toBe(0);
    expect(profile?.toneGuidelines[0]).toContain('Мой блог');
  });

  it('computes voice profile shares, median length and top examples', async () => {
    mockFindUserMyChannel.mockResolvedValue({ id: 5, title: 'FinOps Daily', username: 'finops' });
    mockSnapshotFindFirst.mockResolvedValue({ membersCount: 5000 });
    mockPostFindMany.mockResolvedValue([
      {
        id: 101,
        publishedAt: new Date('2026-11-28T10:00:00Z'),
        text: 'Почему облако дорожает?\n- Первый пункт списка\n- Второй пункт\nПодпишись на канал и напиши в комменты https://example.com',
        views: 3200,
        reactions: 80,
        comments: 15,
        forwards: 45,
        subscribersAtPublish: 4800,
        snapshots: [],
      },
      {
        id: 102,
        publishedAt: new Date('2026-11-25T10:00:00Z'),
        text: 'Короткий разбор бюджета на ноябрь без воды и лишних деталей.',
        views: 1400,
        reactions: 25,
        comments: 2,
        forwards: 10,
        subscribersAtPublish: 4700,
        snapshots: [],
      },
    ]);

    const profile = await loadMyChannelVoiceProfile(7, new Date('2026-12-01T12:00:00Z'));
    expect(profile).not.toBeNull();
    expect(profile?.sampleSize).toBe(2);
    expect(profile?.questionOpeningShare).toBe(50);
    expect(profile?.listPostShare).toBe(50);
    expect(profile?.ctaEndingShare).toBe(50);
    expect(profile?.linkShare).toBe(50);
    expect(profile?.topPostExamples[0]?.postId).toBe(101);
    expect(formatVoiceProfileForPrompt(profile)).toContain('"FinOps Daily" (@finops)');
  });
});
