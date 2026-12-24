import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(__dirname, '../..');

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}

function getServiceBlock(composeSource: string, serviceName: string): string {
  const lines = composeSource.split(/\r?\n/);
  const startIndex = lines.findIndex((line) => line === `  ${serviceName}:`);
  if (startIndex === -1) {
    throw new Error(`Service "${serviceName}" not found`);
  }

  let endIndex = lines.length;
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    if (/^[a-z0-9_-]+:/i.test(lines[i]) || /^ {2}[a-z0-9_-]+:$/i.test(lines[i])) {
      endIndex = i;
      break;
    }
  }

  return lines.slice(startIndex, endIndex).join('\n');
}

describe('Docker Compose PostgreSQL security config (#151)', () => {
  it('binds postgres port strictly to loopback and parameterizes password in base compose', () => {
    const baseCompose = readRepoFile('docker-compose.yml');
    const postgresBlock = getServiceBlock(baseCompose, 'postgres');
    const webBlock = getServiceBlock(baseCompose, 'web');
    const workerBlock = getServiceBlock(baseCompose, 'worker');

    expect(postgresBlock).toContain('- "127.0.0.1:5432:5432"');
    expect(postgresBlock).not.toMatch(/^\s*-\s*["']?(?:0\.0\.0\.0:)?5432:5432["']?\s*$/m);
    expect(postgresBlock).toContain('POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-password}');
    expect(postgresBlock).not.toMatch(/^\s*POSTGRES_PASSWORD:\s*password\s*$/m);

    const expectedDbUrl = 'DATABASE_URL: "postgresql://postgres:${POSTGRES_PASSWORD:-password}@postgres:5432/tgmon?schema=public"';
    expect(webBlock).toContain(expectedDbUrl);
    expect(workerBlock).toContain(expectedDbUrl);
    expect(baseCompose).not.toContain('postgres:password@postgres:5432');
    expect(baseCompose.split(expectedDbUrl).length - 1).toBe(2);
  });

  it('disables postgres port publishing and enforces required password in prod override', () => {
    const prodCompose = readRepoFile('docker-compose.prod.yml');
    const postgresBlock = getServiceBlock(prodCompose, 'postgres');
    const webBlock = getServiceBlock(prodCompose, 'web');
    const workerBlock = getServiceBlock(prodCompose, 'worker');

    expect(postgresBlock).toContain('ports: !reset []');
    expect(postgresBlock).toContain('POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?POSTGRES_PASSWORD не задан}');

    const expectedProdDbUrl = 'DATABASE_URL: "postgresql://postgres:${POSTGRES_PASSWORD}@postgres:5432/tgmon?schema=public"';
    expect(webBlock).toContain(expectedProdDbUrl);
    expect(workerBlock).toContain(expectedProdDbUrl);
  });

  it('keeps postgres port and password overrides untouched in dev override', () => {
    const devCompose = readRepoFile('docker-compose.dev.yml');

    expect(devCompose).not.toMatch(/^\s{2}postgres:$/m);
    expect(devCompose).not.toContain('POSTGRES_PASSWORD:');
    expect(devCompose).not.toContain('postgres:password@');
  });

  it('documents loopback DATABASE_URL and POSTGRES_PASSWORD in .env.example', () => {
    const envExample = readRepoFile('.env.example');

    expect(envExample).toContain('DATABASE_URL="postgresql://postgres:password@127.0.0.1:5432/tgmon?schema=public"');
    expect(envExample).toContain('POSTGRES_PASSWORD=');
  });
});
