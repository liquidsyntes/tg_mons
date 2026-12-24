import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { logger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';

export const DEFAULT_AI_MODEL = 'z-ai/glm-5.3-flash';
export const AI_TOKEN_PREFIX = 'enc:v1:';
const CACHE_TTL_MS = 30_000;

function aiTokenKey(): Buffer {
  const secret = process.env.COLLECT_API_TOKEN;
  if (!secret?.trim()) throw new Error('COLLECT_API_TOKEN is required for AI token encryption');
  return createHash('sha256').update('tgmon-ai-token-v1:' + secret).digest();
}

export function encryptAiToken(plainToken: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', aiTokenKey(), iv, { authTagLength: 16 });
  const ciphertext = Buffer.concat([cipher.update(plainToken, 'utf8'), cipher.final()]);
  return AI_TOKEN_PREFIX + [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}

export function decryptAiToken(storedToken: string | null | undefined): string | null {
  if (!storedToken) return null;
  if (!storedToken.startsWith(AI_TOKEN_PREFIX)) return storedToken;
  try {
    const parts = storedToken.slice(AI_TOKEN_PREFIX.length).split('.');
    if (parts.length !== 3) throw new Error('Invalid AI token format');
    const [iv, tag, ciphertext] = parts.map(part => {
      const bytes = Buffer.from(part, 'base64url');
      if (!part || bytes.toString('base64url') !== part) throw new Error('Invalid AI token encoding');
      return bytes;
    });
    if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid AI token parameters');
    const decipher = createDecipheriv('aes-256-gcm', aiTokenKey(), iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    logger.warn('Could not decrypt saved AI token');
    return null;
  }
}

export interface AiConfig {
  apiKey: string | null;
  model: string;
}

let cachedConfig: Promise<AiConfig> | null = null;
let cachedUntil = 0;

export function invalidateAiConfigCache(): void {
  cachedConfig = null;
  cachedUntil = 0;
}

export async function getAiConfig(): Promise<AiConfig> {
  if (cachedConfig && Date.now() < cachedUntil) return cachedConfig;

  cachedUntil = Date.now() + CACHE_TTL_MS;
  cachedConfig = prisma.systemSetting.findUnique({ where: { id: 'global' } })
    .then(settings => ({
      apiKey: decryptAiToken(settings?.aiToken)?.trim() || process.env.OPENROUTER_API_KEY?.trim() || null,
      model: settings?.aiModel?.trim() || DEFAULT_AI_MODEL,
    }))
    .catch(() => {
      logger.warn('AI settings unavailable; using environment fallback');
      return { apiKey: process.env.OPENROUTER_API_KEY?.trim() || null, model: DEFAULT_AI_MODEL };
    });
  return cachedConfig;
}

export function maskAiToken(token: string | null | undefined): string | null {
  if (!token) return null;
  if (token.length < 8) return '***';
  const prefix = token.startsWith('sk-or-') && token.length > 14 ? 'sk-or-' : '';
  return `${prefix}...${token.slice(-4)}`;
}
