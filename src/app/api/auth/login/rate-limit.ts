import { isIP } from 'node:net';
import { TTLCache } from '@/lib/cache';

const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;

interface LoginWindow {
  resetAt: number;
  attempts: number;
  failures: Map<string | null, number>;
}

const windows = new TTLCache<LoginWindow>(WINDOW_MS, 1000);

function clientIp(headers: Headers): string {
  const realIp = headers.get('x-real-ip')?.trim() ?? '';
  const forwarded = headers.get('x-forwarded-for') ?? '';
  // The proxy must set X-Real-IP itself or append its peer to X-Forwarded-For.
  const forwardedIp = forwarded.slice(forwarded.lastIndexOf(',') + 1).trim();
  for (const ip of [realIp, forwardedIp]) {
    if (ip.length <= 45 && isIP(ip)) return ip;
  }
  return 'unknown';
}

type LoginAttempt =
  | { retryAfter: number }
  | { finish: (result: 'success' | 'failure' | 'error') => void };

export function reserveLoginAttempt(headers: Headers, username: string | null): LoginAttempt {
  const ip = clientIp(headers);
  const now = Date.now();
  let window = windows.get(ip);
  if (!window || now >= window.resetAt) {
    window = { resetAt: now + WINDOW_MS, attempts: 0, failures: new Map() };
    windows.set(ip, window);
  }

  if (window.attempts >= MAX_ATTEMPTS) {
    return { retryAfter: Math.ceil((window.resetAt - now) / 1000) };
  }

  // Reserve before asynchronous authentication. Keep the slot only for a failed login.
  const current = window;
  current.attempts++;
  return {
    finish(result) {
      const previousFailures = current.failures.get(username) ?? 0;
      if (result === 'failure') {
        current.failures.set(username, previousFailures + 1);
        return;
      }

      current.attempts--;
      if (result === 'success') {
        current.attempts -= previousFailures;
        current.failures.delete(username);
      }
      if (current.attempts === 0 && windows.get(ip) === current) {
        windows.invalidate(ip);
      }
    },
  };
}

export function resetLoginRateLimiter(): void {
  windows.invalidate();
}
