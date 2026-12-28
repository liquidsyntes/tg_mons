import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { loadEnvFileIfPresent } from './env';
import { logger } from '../lib/logger';

loadEnvFileIfPresent();

let clientInstance: TelegramClient | null = null;
let connectingPromise: Promise<TelegramClient> | null = null;
let disconnectingPromise: Promise<void> | null = null;

export function isLocalWorkerMode(): boolean {
  return process.env.WORKER_LOCAL_MODE === 'true' || process.argv.includes('--local');
}

export function getTelegramCredentials() {
  const apiIdStr = process.env.TG_API_ID;
  const apiHash = process.env.TG_API_HASH;
  const localMode = isLocalWorkerMode();
  const sessionString = localMode
    ? (process.env.TG_SESSION_LOCAL || '')
    : (process.env.TG_SESSION || process.env.TG_SESSION_LOCAL || '');

  if (!apiIdStr || !apiHash) {
    throw new Error(
      'TG_API_ID and TG_API_HASH must be configured in environment variables (.env).'
    );
  }

  if (localMode && !sessionString) {
    throw new Error(
      'TG_SESSION_LOCAL is required in local worker mode. Run "npm run auth:local" to create an isolated local session.'
    );
  }

  const apiId = parseInt(apiIdStr, 10);
  if (isNaN(apiId)) {
    throw new Error('TG_API_ID must be a valid integer.');
  }

  return { apiId, apiHash, sessionString, localMode };
}

export function getTelegramClient(): Promise<TelegramClient> {
  if (disconnectingPromise) return disconnectingPromise.then(getTelegramClient);
  if (connectingPromise) return connectingPromise;
  if (clientInstance?.connected) return Promise.resolve(clientInstance);

  connectingPromise = connectTelegramClient().finally(() => {
    connectingPromise = null;
  });
  return connectingPromise;
}

async function discardClient(client: TelegramClient): Promise<void> {
  try {
    // teleproto destroy() marks the update loop as stopped and calls disconnect().
    await client.destroy();
  } catch {
    logger.warn('Could not fully dispose of discarded Telegram client');
  }
}

async function connectTelegramClient(): Promise<TelegramClient> {
  const staleClient = clientInstance;
  clientInstance = null;
  if (staleClient) await discardClient(staleClient);

  const { apiId, apiHash, sessionString, localMode } = getTelegramCredentials();
  const session = new StringSession(sessionString);

  const client = new TelegramClient(session, apiId, apiHash, {
    connectionRetries: 5,
    deviceModel: localMode ? 'TgMon Local Dev' : 'TgMon Server Worker',
    systemVersion: 'Windows 11 x64',
    appVersion: '5.7.2 x64',
  });

  try {
    await client.connect();
  } catch (error) {
    await discardClient(client);
    throw error;
  }
  clientInstance = client;
  return client;
}

export function disconnectTelegramClient(): Promise<void> {
  disconnectingPromise ??= disconnectCurrentClient().finally(() => {
    disconnectingPromise = null;
  });
  return disconnectingPromise;
}

async function disconnectCurrentClient(): Promise<void> {
  if (connectingPromise) {
    try {
      await connectingPromise;
    } catch {
      logger.warn('Pending Telegram connection failed during disconnect');
      return;
    }
  }
  const client = clientInstance;
  clientInstance = null;
  if (client) await client.destroy();
}
