import { NextRequest } from 'next/server';
import { afterAll, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { POST } from '../../route';
import { DELETE } from '../route';

const mocks = vi.hoisted(() => ({ verify: vi.fn(), add: vi.fn() }));
vi.mock('@/lib/auth', () => ({ verifyBearerToken: mocks.verify }));
vi.mock('@/lib/worker-client', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/worker-client')>(),
  requestWorkerAddChannel: mocks.add,
}));
vi.mock('@/lib/metrics', () => ({ calculateChannelMetrics: async (id: number) => ({ id }) }));

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === 'true';
const databaseUrl = process.env.DATABASE_URL ?? '';
if (enabled && (!URL.canParse(databaseUrl) || !/^\/[^/]+_ai87_test$/.test(new URL(databaseUrl).pathname))) {
  throw new Error('Dedicated test database required');
}

afterAll(async () => {
  if (enabled) await prisma.$disconnect();
});

it.skipIf(!enabled)('preserves backfill and paid data when the last subscriber leaves during another POST', async () => {
  const [db] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (!db.name.endsWith('_ai87_test')) throw new Error('Connected to an unexpected database');

  const createUser = (username: string) => prisma.user.create({
    data: { username, niches: { create: { name: 'Test' } } }, include: { niches: true },
  });
  const [owner, next, channel, donor] = await prisma.$transaction([
    createUser(`owner_${Date.now()}`),
    createUser(`next_${Date.now()}`),
    prisma.channel.create({ data: { title: 'Shared', type: 'channel' } }),
    prisma.channel.create({ data: { title: 'Donor', type: 'channel' } }),
  ]);
  const channelId = channel.id;
  const scope = { userId: owner.id, nicheId: owner.niches[0].id };
  const remove = () => DELETE(
    new NextRequest(`http://localhost/api/channels/${channelId}?permanent=true`, { method: 'DELETE' }),
    { params: Promise.resolve({ id: String(channelId) }) },
  );

  try {
    await prisma.userChannel.create({ data: { ...scope, channelId } });
    const report = await prisma.aiReport.create({ data: { ...scope, channelId, type: 'summary', content: '{}' } });
    const placement = await prisma.adPlacement.create({
      data: { ...scope, targetChannelId: channelId, donorChannelId: donor.id, priceAmount: 100 },
    });

    mocks.verify.mockResolvedValueOnce({ authorized: true, userId: next.id })
      .mockResolvedValueOnce({ authorized: true, userId: owner.id });
    mocks.add.mockImplementationOnce(async () => {
      // The worker already knows the channel ID but web has not linked the new niche yet.
      expect((await remove()).status).toBe(200);
      expect(await prisma.channel.findUnique({ where: { id: channelId } })).toMatchObject({ isActive: false });
      await prisma.post.create({ data: { channelId, messageId: 1n, publishedAt: new Date() } });
      return channelId;
    });
    const added = await POST(new NextRequest('http://localhost/api/channels', {
      method: 'POST', body: JSON.stringify({ input: '@synthetic', nicheId: next.niches[0].id }),
    }));
    expect(added.status).toBe(201);
    expect(await prisma.channel.findUnique({ where: { id: channelId }, include: { userChannels: true } }))
      .toMatchObject({ isActive: true, userChannels: [{ userId: next.id, nicheId: next.niches[0].id, isActive: true }] });
    expect(await prisma.adPlacement.findUnique({ where: { id: placement.id } })).not.toBeNull();
    expect(await prisma.aiReport.findUnique({ where: { id: report.id } })).toMatchObject({ ...scope, channelId });

    mocks.verify.mockResolvedValueOnce({ authorized: true, userId: null, role: 'ADMIN' });
    expect((await remove()).status).toBe(200);
    expect(await prisma.aiReport.findUnique({ where: { id: report.id }, include: { channel: true } }))
      .toMatchObject({ ...scope, channelId: null, channel: null, content: '{}' });
    expect(await prisma.adPlacement.findUnique({ where: { id: placement.id } })).toBeNull();
    expect(await prisma.post.count({ where: { channelId } })).toBe(0);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, next.id] } } });
    await prisma.channel.deleteMany({ where: { id: { in: [channelId, donor.id] } } });
  }
});
