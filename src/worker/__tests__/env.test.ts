import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEnvFileIfPresent } from '../env';

const TEST_KEYS = [
  'TGMON_ENV_TEST_NEW',
  'TGMON_ENV_TEST_EXISTING',
] as const;

describe('loadEnvFileIfPresent', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgmon-env-'));
    for (const key of TEST_KEYS) {
      delete process.env[key];
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const key of TEST_KEYS) {
      delete process.env[key];
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('loads variables from an existing env file', () => {
    const envFile = path.join(tempDir, '.env');
    fs.writeFileSync(envFile, 'TGMON_ENV_TEST_NEW=from-file\n', 'utf-8');

    loadEnvFileIfPresent(envFile);

    expect(process.env.TGMON_ENV_TEST_NEW).toBe('from-file');
  });

  it('keeps existing process.env values with higher priority than the file', () => {
    const envFile = path.join(tempDir, '.env');
    process.env.TGMON_ENV_TEST_EXISTING = 'from-process';
    fs.writeFileSync(
      envFile,
      'TGMON_ENV_TEST_EXISTING=from-file\nTGMON_ENV_TEST_NEW=from-file\n',
      'utf-8',
    );

    loadEnvFileIfPresent(envFile);

    expect(process.env.TGMON_ENV_TEST_EXISTING).toBe('from-process');
    expect(process.env.TGMON_ENV_TEST_NEW).toBe('from-file');
  });

  it('ignores ENOENT for an explicit missing file path', () => {
    const missingFile = path.join(tempDir, 'does-not-exist.env');

    expect(() => loadEnvFileIfPresent(missingFile)).not.toThrow();
  });

  it('ignores ENOENT when called without arguments and default .env is missing', () => {
    const enoentError = Object.assign(new Error('no such file or directory'), { code: 'ENOENT' });
    const spy = vi.spyOn(process, 'loadEnvFile').mockImplementation(() => {
      throw enoentError;
    });

    expect(() => loadEnvFileIfPresent()).not.toThrow();
    expect(spy).toHaveBeenCalledOnce();
    expect(spy).toHaveBeenCalledWith('.env');
  });

  it('returns without throwing when process.loadEnvFile is unavailable', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(process, 'loadEnvFile');
    Object.defineProperty(process, 'loadEnvFile', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      expect(() => loadEnvFileIfPresent(path.join(tempDir, '.env'))).not.toThrow();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(process, 'loadEnvFile', originalDescriptor);
      }
    }
  });

  it('rethrows non-ENOENT errors without swallowing them', () => {
    const permissionError = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    vi.spyOn(process, 'loadEnvFile').mockImplementation(() => {
      throw permissionError;
    });

    expect(() => loadEnvFileIfPresent(path.join(tempDir, '.env'))).toThrow(permissionError);
  });
});
