import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/headers', () => ({ headers: vi.fn() }));

import { NextRequest } from 'next/server';
import { isPublicPath, proxy } from './proxy';

const ADMIN = 'admin';
const PASSWORD = 'test-secret';
const AUTH = `Basic ${Buffer.from(`${ADMIN}:${PASSWORD}`).toString('base64')}`;

function request(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(path, 'https://benchmark.example'), { headers });
}

function expectPublic(path: string) {
  const response = proxy(request(path));
  expect(response.headers.get('www-authenticate'), `${path} must not challenge anonymous visitors`).toBeNull();
  expect(response.status, path).toBe(200);
}

function expectProtected(path: string) {
  const response = proxy(request(path));
  expect(response.status, path).toBe(401);
  expect(response.headers.get('www-authenticate'), path).toContain('Basic');
}

beforeEach(() => {
  vi.stubEnv('BENCHMARK_ADMIN_USER', ADMIN);
  vi.stubEnv('BENCHMARK_ADMIN_PASSWORD', PASSWORD);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('public benchmark surfaces', () => {
  it('serves the public pages without an auth challenge', () => {
    for (const path of ['/', '/scenarios', '/deterministic', '/live']) {
      expectPublic(path);
    }
  });

  it('serves the public read-only APIs without an auth challenge', () => {
    for (const path of [
      '/api/public/snapshot',
      '/api/public/deterministic',
      '/api/public/results',
      '/api/public/results-chat',
    ]) {
      expectPublic(path);
    }
  });

  it('serves static assets and published open-data files', () => {
    for (const path of [
      '/_next/static/chunks/app.js',
      '/_next/image?url=%2Fnext.svg&w=64&q=75',
      '/data/deterministic-v2.json',
      '/favicon.ico',
      '/robots.txt',
    ]) {
      expectPublic(path);
    }
  });

  it('does not treat similarly named paths as public', () => {
    expect(isPublicPath('/administrator')).toBe(false);
    expect(isPublicPath('/api/publicity')).toBe(false);
    expect(isPublicPath('/deterministic/private')).toBe(false);
  });
});

describe('admin surfaces', () => {
  it('challenges anonymous visitors on admin pages and APIs', () => {
    for (const path of ['/admin', '/admin/suites', '/api/runs', '/api/settings', '/api/deterministic/runs']) {
      expectProtected(path);
    }
  });

  it('lets authenticated admins through', () => {
    const response = proxy(request('/admin/suites', { authorization: AUTH }));
    expect(response.status).toBe(200);
    expect(response.headers.get('www-authenticate')).toBeNull();
  });
});
