import type { Channel } from '@prisma/client';
import { logger } from '@/lib/logger';
import { sanitizeOperationalError } from '@/lib/ops';
import { prisma } from '@/lib/prisma';
import { getTelegramClient } from './client';
import { addChannelByInput, collectChannelData } from './collector';
import { collectSensitiveEnvSecrets } from './operational-errors';
import type { TaskCoordinator } from './task-coordinator';

export function addChannelWithInitialBackfill(
  coordinator: TaskCoordinator,
  input: string,
  isMine = false,
): Promise<Channel> {
  return coordinator.run('add-channel', async signal => {
    const channel = await addChannelByInput(input, isMine);
    if (signal.aborted) return channel;

    try {
      const client = await getTelegramClient();
      await collectChannelData(client, channel, true, signal);
    } catch (error) {
      if (signal.aborted && error === signal.reason) return channel;
      logger.warn('Initial channel backfill failed', { channelId: channel.id });
      const lastError = error instanceof Error
        ? sanitizeOperationalError(error.message, collectSensitiveEnvSecrets())
        : null;
      await prisma.channel.update({
        where: { id: channel.id },
        data: { lastError: lastError || 'Ошибка первичного сбора' },
      });
    }
    return channel;
  });
}
