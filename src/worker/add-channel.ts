import type { Channel } from '@prisma/client';
import { logger } from '@/lib/logger';
import { materializeDailyMetrics } from '@/lib/materialize';
import { sanitizeOperationalError } from '@/lib/ops';
import { prisma } from '@/lib/prisma';
import { getTelegramClient } from './client';
import { addChannelByInput, collectChannelData } from './collector';
import { evaluateAndSaveChannelFraudSignals } from './fraud-evaluator';
import { collectSensitiveEnvSecrets } from './operational-errors';
import type { TaskCoordinator } from './task-coordinator';

function sanitizeWorkerError(error: unknown): string | null {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : null;
  return sanitizeOperationalError(raw, collectSensitiveEnvSecrets());
}

export function addChannelWithInitialBackfill(
  coordinator: TaskCoordinator,
  input: string,
  isMine = false,
): Promise<Channel> {
  return coordinator.run('add-channel', async signal => {
    const channel = await addChannelByInput(input, isMine);
    if (signal.aborted) return channel;

    let backfillResult: Awaited<ReturnType<typeof collectChannelData>>;
    try {
      const client = await getTelegramClient();
      backfillResult = await collectChannelData(client, channel, true, signal);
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
      return channel;
    }

    if (signal.aborted || backfillResult?.interrupted) {
      return channel;
    }

    try {
      await materializeDailyMetrics(channel.id, 30);
    } catch (error) {
      logger.error(
        'Initial channel materialization failed',
        { channelId: channel.id, title: channel.title },
        sanitizeWorkerError(error) ?? 'Ошибка материализации метрик',
      );
    }

    if (signal.aborted) return channel;

    try {
      await evaluateAndSaveChannelFraudSignals(channel);
    } catch (error) {
      logger.error(
        'Initial channel fraud evaluation failed',
        { channelId: channel.id, title: channel.title },
        sanitizeWorkerError(error) ?? 'Ошибка оценки антифрод-сигналов',
      );
    }

    return channel;
  });
}
