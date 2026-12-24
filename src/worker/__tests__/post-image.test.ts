import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import bigInt from 'big-integer';

const imageStore = vi.hoisted(() => ({ findUnique: vi.fn(), upsert: vi.fn() }));
vi.mock('../../lib/prisma', () => ({ prisma: { postImage: imageStore } }));
vi.mock('../fetcher', () => ({
  withRateLimitAndRetry: (run: () => Promise<unknown>) => run(),
  withTimeout: (run: () => Promise<unknown>) => run(),
}));

import { MAX_DOCUMENT_IMAGE_BYTES, MAX_IMAGE_BYTES, TARGET_THUMB_BYTES, savePostImage } from '../post-image';

function photoMessageWithSizes(sizes: Api.TypePhotoSize[]): Api.Message {
  return new Api.Message({
    id: 7,
    message: 'Анонс',
    date: 1,
    peerId: new Api.PeerChannel({ channelId: bigInt(1) }),
    media: new Api.MessageMediaPhoto({
      photo: new Api.Photo({
        id: bigInt(1), accessHash: bigInt(2), fileReference: Buffer.alloc(0),
        date: 1, dcId: 1,
        sizes,
      }),
    }),
  });
}

function documentImageMessage(size: number, mimeType = 'image/png'): Api.Message {
  return new Api.Message({
    id: 8,
    message: 'Документ-картинка',
    date: 1,
    peerId: new Api.PeerChannel({ channelId: bigInt(1) }),
    media: new Api.MessageMediaDocument({
      document: new Api.Document({
        id: bigInt(10),
        accessHash: bigInt(20),
        fileReference: Buffer.alloc(0),
        date: 1,
        mimeType,
        size: bigInt(size),
        dcId: 1,
        attributes: [],
      }),
    }),
  });
}

function photoMessage(size = 1000, progressive = false): Api.Message {
  return photoMessageWithSizes(
    progressive
      ? [
          new Api.PhotoSize({ type: 's', w: 160, h: 160, size: 1000 }),
          new Api.PhotoSizeProgressive({ type: 'x', w: 640, h: 640, sizes: [size] }),
        ]
      : [new Api.PhotoSize({ type: 'x', w: 640, h: 640, size })],
  );
}

describe('savePostImage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    imageStore.findUnique.mockResolvedValue(null);
  });

  it('downloads a bounded Telegram photo once and stores it with the post', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const image = Buffer.from([1, 2, 3]);
    const download = vi.spyOn(client, 'downloadMedia').mockResolvedValue(image);
    const message = photoMessage();

    await savePostImage(client, message, 42);

    expect(download).toHaveBeenCalledWith(message, { thumb: 0 });
    expect(imageStore.upsert).toHaveBeenCalledWith({
      where: { postId: 42 }, create: { postId: 42, contentType: 'image/jpeg', data: Uint8Array.from(image) }, update: {},
    });

    imageStore.findUnique.mockResolvedValue({ postId: 42 });
    await savePostImage(client, message, 42);
    expect(download).toHaveBeenCalledOnce();
  });

  it('prefers the largest photo variant within 150 KB target', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const download = vi.spyOn(client, 'downloadMedia').mockResolvedValue(Buffer.from([1, 2]));
    const message = photoMessageWithSizes([
      new Api.PhotoSize({ type: 's', w: 320, h: 320, size: 30_000 }),
      new Api.PhotoSize({ type: 'm', w: 640, h: 640, size: 120_000 }),
      new Api.PhotoSize({ type: 'y', w: 1280, h: 1280, size: 600_000 }),
    ]);

    await savePostImage(client, message, 42);

    expect(download).toHaveBeenCalledWith(message, { thumb: 1 });
    expect(imageStore.upsert).toHaveBeenCalledOnce();
  });

  it('falls back to the smallest eligible photo when all variants exceed 150 KB', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const download = vi.spyOn(client, 'downloadMedia').mockResolvedValue(Buffer.from([1, 2]));
    const message = photoMessageWithSizes([
      new Api.PhotoSize({ type: 'y', w: 1280, h: 1280, size: 700_000 }),
      new Api.PhotoSize({ type: 'm', w: 800, h: 800, size: 300_000 }),
    ]);

    await savePostImage(client, message, 42);

    expect(download).toHaveBeenCalledWith(message, { thumb: 0 });
    expect(imageStore.upsert).toHaveBeenCalledOnce();
  });

  it('selects the exact 150 KB boundary variant when available', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const download = vi.spyOn(client, 'downloadMedia').mockResolvedValue(Buffer.from([1, 2]));
    const message = photoMessageWithSizes([
      new Api.PhotoSize({ type: 's', w: 320, h: 320, size: 40_000 }),
      new Api.PhotoSize({ type: 'm', w: 640, h: 640, size: TARGET_THUMB_BYTES }),
      new Api.PhotoSize({ type: 'y', w: 1280, h: 1280, size: 500_000 }),
    ]);

    await savePostImage(client, message, 42);

    expect(download).toHaveBeenCalledWith(message, { thumb: 1 });
  });

  it('skips oversized images before downloading', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const download = vi.spyOn(client, 'downloadMedia');
    await savePostImage(client, photoMessage(MAX_IMAGE_BYTES + 1), 42);
    expect(download).not.toHaveBeenCalled();
    expect(imageStore.upsert).not.toHaveBeenCalled();
  });

  it('selects a progressive photo size through its teleproto index', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const download = vi.spyOn(client, 'downloadMedia').mockResolvedValue(Buffer.from([1]));
    const message = photoMessage(100_000, true);
    await savePostImage(client, message, 42);
    expect(download).toHaveBeenCalledWith(message, { thumb: 1 });
  });

  it('rejects a response larger than the storage limit', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    vi.spyOn(client, 'downloadMedia').mockResolvedValue(Buffer.alloc(MAX_IMAGE_BYTES + 1));
    await savePostImage(client, photoMessage(), 42);
    expect(imageStore.upsert).not.toHaveBeenCalled();
  });

  it('stores document images up to 250 KB and skips oversized document images', async () => {
    const client = new TelegramClient(new StringSession(''), 1, 'test', {});
    const payload = Buffer.from([4, 5, 6]);
    const download = vi.spyOn(client, 'downloadMedia').mockResolvedValueOnce(payload);

    await savePostImage(client, documentImageMessage(200_000, 'image/png'), 50);
    expect(download).toHaveBeenCalledTimes(1);
    expect(imageStore.upsert).toHaveBeenCalledWith({
      where: { postId: 50 },
      create: { postId: 50, contentType: 'image/png', data: Uint8Array.from(payload) },
      update: {},
    });

    imageStore.upsert.mockClear();
    await savePostImage(client, documentImageMessage(MAX_DOCUMENT_IMAGE_BYTES + 1, 'image/png'), 51);
    expect(download).toHaveBeenCalledTimes(1);
    expect(imageStore.upsert).not.toHaveBeenCalled();

    download.mockResolvedValueOnce(Buffer.alloc(MAX_DOCUMENT_IMAGE_BYTES + 1));
    await savePostImage(client, documentImageMessage(200_000, 'image/png'), 52);
    expect(imageStore.upsert).not.toHaveBeenCalled();
  });
});
