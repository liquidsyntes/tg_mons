import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import bigInt from 'big-integer';
import { collectChannelData } from '../collector';
import { fetchChannelMessages, fetchFullChannel, resolveChannelEntity } from '../fetcher';
import {
  getExistingGroupPost,
  getPreviousSnapshot,
  saveMentions,
  saveSnapshot,
  updateChannelState,
  upsertPostWithReactions,
} from '../persister';
import { savePostImage } from '../post-image';

vi.mock('../persister');
vi.mock('../post-image');
vi.mock('../../lib/prisma', () => ({ prisma: {} }));
vi.mock('../fetcher', async importOriginal => ({
  ...await importOriginal<typeof import('../fetcher')>(),
  resolveChannelEntity: vi.fn(), fetchFullChannel: vi.fn(), fetchChannelMessages: vi.fn(),
  withRateLimitAndRetry: (fn: () => Promise<unknown>) => fn(),
  withTimeout: (fn: () => Promise<unknown>) => fn(),
}));

const channel = { id: 1, title: 'Test', username: 'source_channel', tgId: 1n, lastMessageId: null };
const message = (id: number, text: string, richMessage?: Api.RichMessage) => {
  const result = new Api.Message({
    id, message: text, date: Math.floor(Date.now() / 1000),
    peerId: new Api.PeerChannel({ channelId: bigInt(1) }), views: 100,
  });
  result.richMessage = richMessage;
  return result;
};
const article = (part = false) => new Api.RichMessage({
  part, blocks: [new Api.PageBlockParagraph({ text: new Api.TextPlain({ text: 'Реклама @test_partner' }) })],
  photos: [], documents: [],
});

describe('article collection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveChannelEntity).mockResolvedValue(new Api.PeerChannel({ channelId: bigInt(1) }));
    vi.mocked(fetchFullChannel).mockRejectedValue(new Error('Optional statistics unavailable'));
    vi.mocked(getPreviousSnapshot).mockResolvedValue(null);
  });

  it('passes article text and ad classification to storage and extracts mentions', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    vi.mocked(fetchChannelMessages).mockResolvedValue([message(12, '', article())]);
    // Only the post ID is consumed after persistence.
    vi.mocked(upsertPostWithReactions).mockImplementation(async input => ({
      ...input, reactionBreakdown: input.reactionBreakdown?.map(item => ({ emoji: item.emoji, count: item.count })) ?? null, id: 42, isAd: input.isAd ?? false, contentType: input.contentType ?? 'text', eventsScannedAt: null, deletedAt: null, deletedAfterHours: null, lastCheckedAt: null,
    }));
    await collectChannelData(client, channel);
    expect(upsertPostWithReactions).toHaveBeenCalledWith(expect.objectContaining({
      messageId: 12n, text: 'Реклама @test_partner', isAd: true,
    }));
    expect(saveMentions).toHaveBeenCalledWith(42, 1, [{ type: 'mention', targetUsername: 'test_partner' }]);
  });

  it('preserves existing content on hydration failure and continues with the next post', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    vi.spyOn(client, 'getRichMessage').mockRejectedValue(new Error('unavailable'));
    vi.mocked(fetchChannelMessages).mockResolvedValue([message(12, '', article(true)), message(13, 'Обычный пост')]);
    vi.mocked(upsertPostWithReactions).mockImplementation(async input => ({ ...input, reactionBreakdown: input.reactionBreakdown?.map(item => ({ emoji: item.emoji, count: item.count })) ?? null, id: 42, isAd: input.isAd ?? false, contentType: input.contentType ?? 'text', eventsScannedAt: null, deletedAt: null, deletedAfterHours: null, lastCheckedAt: null }));
    const result = await collectChannelData(client, channel);
    expect(result.postsAdded).toBe(2);
    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(1, expect.objectContaining({ text: null, isAd: undefined }));
    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(2, expect.objectContaining({ text: 'Обычный пост' }));
    expect(saveMentions).toHaveBeenCalledTimes(1);
  });

  it('continues collecting posts when an image cannot be saved', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    vi.mocked(fetchChannelMessages).mockResolvedValue([message(12, 'Первый'), message(13, 'Второй')]);
    vi.mocked(upsertPostWithReactions).mockImplementation(async input => ({ ...input, reactionBreakdown: input.reactionBreakdown?.map(item => ({ emoji: item.emoji, count: item.count })) ?? null, id: 42, isAd: input.isAd ?? false, contentType: input.contentType ?? 'text', eventsScannedAt: null, deletedAt: null, deletedAfterHours: null, lastCheckedAt: null }));
    vi.mocked(savePostImage).mockRejectedValueOnce(new Error('Telegram image unavailable'));

    const result = await collectChannelData(client, channel);

    expect(result.postsAdded).toBe(2);
    expect(savePostImage).toHaveBeenCalledTimes(2);
  });

  it('keeps album reactions and their breakdown from the primary message', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const primary = message(12, 'Альбом');
    const child = message(13, 'Фото');
    primary.groupedId = bigInt(99);
    child.groupedId = bigInt(99);
    primary.reactions = new Api.MessageReactions({ results: [
      new Api.ReactionCount({ reaction: new Api.ReactionEmoji({ emoticon: '🔥' }), count: 8 }),
    ] });
    child.reactions = new Api.MessageReactions({ results: [
      new Api.ReactionCount({ reaction: new Api.ReactionEmoji({ emoticon: '👍' }), count: 2 }),
    ] });
    vi.mocked(fetchChannelMessages).mockResolvedValue([primary, child]);
    vi.mocked(getExistingGroupPost)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 42, channelId: 1, messageId: 12n, groupedId: 99n,
        publishedAt: new Date(primary.date * 1000), views: 100, reactions: 8,
        reactionBreakdown: [{ emoji: '🔥', count: 8 }], comments: null, forwards: null,
        text: 'Альбом', subscribersAtPublish: null, isAd: false, contentType: 'photo', eventsScannedAt: null, deletedAt: null, deletedAfterHours: null, lastCheckedAt: null,
      });
    vi.mocked(upsertPostWithReactions).mockImplementation(async input => ({ ...input,
      reactionBreakdown: input.reactionBreakdown?.map(item => ({ emoji: item.emoji, count: item.count })) ?? null, id: 42,
      isAd: input.isAd ?? false, contentType: input.contentType ?? 'text', eventsScannedAt: null, deletedAt: null, deletedAfterHours: null, lastCheckedAt: null }));

    await collectChannelData(client, channel);

    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(1, expect.objectContaining({
      messageId: 12n, reactions: 8, reactionBreakdown: [{ emoji: '🔥', count: 8 }],
    }));
    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(2, expect.objectContaining({
      messageId: 12n, reactions: null, reactionBreakdown: null,
    }));
  });

  it('continues with the next message when reading reactions throws', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const damaged = message(12, 'Первый');
    Object.defineProperty(damaged, 'reactions', { get() { throw new Error('damaged reactions'); } });
    const next = message(13, 'Второй');
    next.reactions = new Api.MessageReactions({ results: [
      new Api.ReactionCount({ reaction: new Api.ReactionEmoji({ emoticon: '👍' }), count: 3 }),
    ] });
    vi.mocked(fetchChannelMessages).mockResolvedValue([damaged, next]);
    vi.mocked(upsertPostWithReactions).mockImplementation(async input => ({ ...input,
      reactionBreakdown: input.reactionBreakdown?.map(item => ({ emoji: item.emoji, count: item.count })) ?? null,
      id: 42, isAd: input.isAd ?? false, contentType: input.contentType ?? 'text', eventsScannedAt: null, deletedAt: null, deletedAfterHours: null, lastCheckedAt: null,
    }));

    const result = await collectChannelData(client, channel);

    expect(result.postsAdded).toBe(2);
    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(1, expect.objectContaining({ reactions: null, reactionBreakdown: null }));
    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(2, expect.objectContaining({ reactions: 3,
      reactionBreakdown: [{ emoji: '👍', count: 3 }] }));
  });

  it('sorts descending getMessages album batches ascending and preserves root ad flag, reactions and forwards', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const posts = createAlbumStore();

    const msg103 = message(103, '');
    msg103.groupedId = bigInt(777);
    msg103.views = 485;
    msg103.media = new Api.MessageMediaDocument({
      document: new Api.Document({
        id: bigInt(3),
        accessHash: bigInt(3),
        fileReference: Buffer.alloc(0),
        date: 1,
        mimeType: 'video/mp4',
        size: bigInt(100),
        dcId: 1,
        attributes: [],
      }),
    });

    const msg102 = message(102, '');
    msg102.groupedId = bigInt(777);
    msg102.views = 490;
    msg102.media = new Api.MessageMediaPhoto({});

    const msg101 = message(101, 'Реклама @partner');
    msg101.groupedId = bigInt(777);
    msg101.views = 500;
    msg101.forwards = 4;
    msg101.media = new Api.MessageMediaPhoto({});
    msg101.reactions = new Api.MessageReactions({
      results: [
        new Api.ReactionCount({ reaction: new Api.ReactionEmoji({ emoticon: '🔥' }), count: 10 }),
        new Api.ReactionCount({ reaction: new Api.ReactionEmoji({ emoticon: '👍' }), count: 5 }),
      ],
    });

    vi.mocked(fetchChannelMessages).mockResolvedValue([msg103, msg102, msg101]);

    await collectChannelData(client, channel);

    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(1, expect.objectContaining({
      messageId: 101n,
      text: 'Реклама @partner',
      isAd: true,
      reactions: 15,
      reactionBreakdown: [{ emoji: '🔥', count: 10 }, { emoji: '👍', count: 5 }],
      forwards: 4,
      views: 500,
      contentType: 'photo',
    }));
    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(2, expect.objectContaining({
      messageId: 101n,
      text: null,
      isAd: undefined,
      reactions: null,
      reactionBreakdown: null,
      forwards: null,
      views: null,
      contentType: undefined,
    }));
    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(3, expect.objectContaining({
      messageId: 101n,
      text: null,
      isAd: undefined,
      reactions: null,
      reactionBreakdown: null,
      forwards: null,
      views: null,
      contentType: undefined,
    }));

    expect(posts.size).toBe(1);
    expect(posts.get(101n)).toEqual(expect.objectContaining({
      messageId: 101n,
      groupedId: 777n,
      text: 'Реклама @partner',
      isAd: true,
      reactions: 15,
      reactionBreakdown: [{ emoji: '🔥', count: 10 }, { emoji: '👍', count: 5 }],
      forwards: 4,
      views: 500,
      contentType: 'photo',
    }));
    expect(saveMentions).toHaveBeenCalledTimes(1);
    expect(saveMentions).toHaveBeenCalledWith(42, 1, [{ type: 'mention', targetUsername: 'partner' }]);

    await collectChannelData(client, channel);

    expect(posts.size).toBe(1);
    expect(posts.get(101n)).toEqual(expect.objectContaining({
      messageId: 101n,
      isAd: true,
      reactions: 15,
      reactionBreakdown: [{ emoji: '🔥', count: 10 }, { emoji: '👍', count: 5 }],
      forwards: 4,
      contentType: 'photo',
    }));
  });

  it('preserves isAd on an existing album when only captionless child frames are collected', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const posts = createAlbumStore([{
      id: 42,
      channelId: 1,
      messageId: 101n,
      groupedId: 777n,
      publishedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
      views: 500,
      reactions: 15,
      reactionBreakdown: [{ emoji: '🔥', count: 10 }, { emoji: '👍', count: 5 }],
      comments: null,
      forwards: 4,
      text: 'Реклама @partner',
      subscribersAtPublish: null,
      isAd: true,
      contentType: 'photo',
      eventsScannedAt: null,
      deletedAt: null,
      deletedAfterHours: null,
      lastCheckedAt: null,
    }]);

    const msg103 = message(103, '');
    msg103.groupedId = bigInt(777);
    msg103.views = 480;
    msg103.media = new Api.MessageMediaPhoto({});

    const msg102 = message(102, '');
    msg102.groupedId = bigInt(777);
    msg102.views = 490;
    msg102.media = new Api.MessageMediaPhoto({});

    vi.mocked(fetchChannelMessages).mockResolvedValue([msg103, msg102]);

    await collectChannelData(client, channel);

    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(1, expect.objectContaining({
      messageId: 101n,
      text: null,
      isAd: undefined,
      reactions: null,
      forwards: null,
      contentType: undefined,
    }));
    expect(upsertPostWithReactions).toHaveBeenNthCalledWith(2, expect.objectContaining({
      messageId: 101n,
      text: null,
      isAd: undefined,
      reactions: null,
      forwards: null,
      contentType: undefined,
    }));
    expect(posts.get(101n)?.isAd).toBe(true);
    expect(posts.get(101n)?.reactions).toBe(15);
    expect(posts.get(101n)?.forwards).toBe(4);
    expect(saveMentions).not.toHaveBeenCalled();
  });

  it('enriches an empty album root when caption, ad markers, reactions and forwards sit on a child item', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const posts = createAlbumStore();

    const msg103 = message(103, '');
    msg103.groupedId = bigInt(888);
    msg103.views = 310;
    msg103.media = new Api.MessageMediaPhoto({});

    const msg102 = message(102, 'Реклама @partner');
    msg102.groupedId = bigInt(888);
    msg102.views = 320;
    msg102.forwards = 3;
    msg102.media = new Api.MessageMediaPhoto({});
    msg102.reactions = new Api.MessageReactions({
      results: [new Api.ReactionCount({ reaction: new Api.ReactionEmoji({ emoticon: '🔥' }), count: 9 })],
    });

    const msg101 = message(101, '');
    msg101.groupedId = bigInt(888);
    msg101.views = 300;
    msg101.media = new Api.MessageMediaPhoto({});

    vi.mocked(fetchChannelMessages).mockResolvedValue([msg103, msg102, msg101]);

    await collectChannelData(client, channel);

    expect(posts.size).toBe(1);
    expect(posts.get(101n)).toEqual(expect.objectContaining({
      messageId: 101n,
      text: 'Реклама @partner',
      isAd: true,
      reactions: 9,
      reactionBreakdown: [{ emoji: '🔥', count: 9 }],
      forwards: 3,
      views: 320,
    }));
    expect(saveMentions).toHaveBeenCalledTimes(1);
    expect(saveMentions).toHaveBeenCalledWith(42, 1, [{ type: 'mention', targetUsername: 'partner' }]);

    await collectChannelData(client, channel);

    expect(posts.get(101n)).toEqual(expect.objectContaining({
      messageId: 101n,
      text: 'Реклама @partner',
      isAd: true,
      reactions: 9,
      forwards: 3,
    }));
    expect(saveMentions).toHaveBeenCalledTimes(2);
    expect(saveMentions).toHaveBeenNthCalledWith(2, 42, 1, [{ type: 'mention', targetUsername: 'partner' }]);
  });

  it('clears mentions when a post or album caption is edited to remove links', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    createAlbumStore();

    vi.mocked(fetchChannelMessages).mockResolvedValueOnce([message(50, 'Реклама @partner')]);
    await collectChannelData(client, channel);
    expect(saveMentions).toHaveBeenLastCalledWith(42, 1, [{ type: 'mention', targetUsername: 'partner' }]);

    vi.mocked(fetchChannelMessages).mockResolvedValueOnce([message(50, 'Обновлённый текст без ссылок')]);
    await collectChannelData(client, channel);
    expect(saveMentions).toHaveBeenLastCalledWith(42, 1, []);

    const albumRootEdited = message(101, 'Альбом без упоминаний');
    albumRootEdited.groupedId = bigInt(901);
    const albumChild = message(102, '');
    albumChild.groupedId = bigInt(901);
    vi.mocked(fetchChannelMessages).mockResolvedValueOnce([albumChild, albumRootEdited]);
    await collectChannelData(client, channel);
    expect(saveMentions).toHaveBeenLastCalledWith(43, 1, []);
  });

  it('accumulates and deduplicates mentions across album frames and preserves root mentions on partial child slices', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    createAlbumStore();

    const forward1 = new Api.MessageFwdHeader({
      fromId: new Api.PeerChannel({ channelId: bigInt(7) }),
      channelPost: 501,
      date: 1,
    });
    const forward2 = new Api.MessageFwdHeader({
      fromId: new Api.PeerChannel({ channelId: bigInt(7) }),
      channelPost: 502,
      date: 1,
    });

    const msg201 = message(201, 'Часть 1 @partner_a');
    msg201.groupedId = bigInt(950);
    msg201.fwdFrom = forward1;

    const msg202 = message(202, 'Часть 2 https://t.me/partner_a/77 и @partner_b');
    msg202.groupedId = bigInt(950);
    msg202.fwdFrom = forward2;

    vi.mocked(fetchChannelMessages).mockResolvedValueOnce([msg202, msg201]);
    await collectChannelData(client, channel);

    expect(saveMentions).toHaveBeenCalledTimes(1);
    expect(saveMentions).toHaveBeenCalledWith(42, 1, [
      { type: 'forward', targetTgId: 7n, targetMessageId: 501n },
      { type: 'mention', targetUsername: 'partner_a', targetMessageId: 77n },
      { type: 'mention', targetUsername: 'partner_b' },
    ]);

    const partialChild = message(203, 'Дополнение @partner_c');
    partialChild.groupedId = bigInt(950);
    vi.mocked(fetchChannelMessages).mockResolvedValueOnce([partialChild]);
    await collectChannelData(client, channel);

    expect(saveMentions).toHaveBeenLastCalledWith(
      42,
      1,
      [{ type: 'mention', targetUsername: 'partner_c' }],
      { preserveExisting: true },
    );
  });

  it('propagates fetchChannelMessages failure and skips updateChannelState even when FullChannel succeeds', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    vi.mocked(fetchFullChannel).mockResolvedValueOnce(
      new Api.messages.ChatFull({
        fullChat: new Api.ChannelFull({
          id: bigInt(1),
          about: '',
          participantsCount: 250,
          readInboxMaxId: 0,
          readOutboxMaxId: 0,
          unreadCount: 0,
          chatPhoto: new Api.PhotoEmpty({ id: bigInt(0) }),
          notifySettings: new Api.PeerNotifySettings({}),
          botInfo: [],
          pts: 0,
        }),
        chats: [],
        users: [],
      }),
    );
    vi.mocked(fetchChannelMessages).mockRejectedValueOnce(new Error('FLOOD_WAIT_30'));

    await expect(collectChannelData(client, channel, true)).rejects.toThrow('FLOOD_WAIT_30');

    expect(saveSnapshot).toHaveBeenCalledWith(1, 250);
    expect(updateChannelState).not.toHaveBeenCalled();
  });

  it('propagates post persistence failure and skips updateChannelState', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    vi.mocked(fetchChannelMessages).mockResolvedValueOnce([message(15, 'Пост')]);
    vi.mocked(upsertPostWithReactions).mockRejectedValueOnce(new Error('DB write failed'));

    await expect(collectChannelData(client, channel, true)).rejects.toThrow('DB write failed');

    expect(updateChannelState).not.toHaveBeenCalled();
  });

  it('propagates Telegram session auth error from fetchFullChannel before fetchChannelMessages', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const sessionError = Object.assign(new Error('RPCError'), { errorMessage: 'SESSION_REVOKED' });
    vi.mocked(fetchFullChannel).mockRejectedValueOnce(sessionError);

    await expect(collectChannelData(client, channel, true)).rejects.toBe(sessionError);

    expect(fetchChannelMessages).not.toHaveBeenCalled();
    expect(updateChannelState).not.toHaveBeenCalled();
  });
});

type StoredPost = Awaited<ReturnType<typeof upsertPostWithReactions>>;

function createAlbumStore(initialPosts: StoredPost[] = []) {
  const posts = new Map<bigint, StoredPost>(initialPosts.map(post => [post.messageId, post]));
  let nextId = initialPosts.reduce((max, post) => Math.max(max, post.id), 41) + 1;

  vi.mocked(getExistingGroupPost).mockImplementation(async (channelId, groupedId) => {
    const matches = [...posts.values()]
      .filter(post => post.channelId === channelId && post.groupedId === groupedId)
      .sort((left, right) => Number(left.messageId - right.messageId));
    return matches[0] ?? null;
  });

  vi.mocked(upsertPostWithReactions).mockImplementation(async input => {
    const existing = posts.get(input.messageId);
    const reactionBreakdown = input.reactionBreakdown?.map(item => ({ emoji: item.emoji, count: item.count }));
    const normalizedUpdateText = input.text && input.text.trim().length > 0 ? input.text : undefined;
    const saved: StoredPost = existing
      ? {
          ...existing,
          views: input.views ?? existing.views,
          reactions: input.reactions ?? existing.reactions,
          reactionBreakdown: reactionBreakdown !== undefined ? reactionBreakdown : existing.reactionBreakdown,
          comments: input.comments ?? existing.comments,
          forwards: input.forwards ?? existing.forwards,
          text: normalizedUpdateText ?? existing.text,
          groupedId: input.groupedId ?? existing.groupedId,
          isAd: input.isAd ?? existing.isAd,
          contentType: input.contentType ?? existing.contentType,
        }
      : {
          id: nextId++,
          channelId: input.channelId,
          messageId: input.messageId,
          groupedId: input.groupedId,
          publishedAt: input.publishedAt,
          views: input.views,
          reactions: input.reactions,
          reactionBreakdown: reactionBreakdown ?? null,
          comments: input.comments,
          forwards: input.forwards,
          text: input.text,
          subscribersAtPublish: input.subscribersAtPublish,
          isAd: input.isAd ?? false,
          contentType: input.contentType ?? 'text',
          eventsScannedAt: null,
          deletedAt: null,
          deletedAfterHours: null,
          lastCheckedAt: null,
        };
    posts.set(saved.messageId, saved);
    return saved;
  });

  return posts;
}
