import { NextRequest, NextResponse } from 'next/server';
import { authorizeAdmin } from './lib/admin-auth';

/**
 * Public surfaces of the benchmark. Everything else (admin UI and admin APIs)
 * requires HTTP Basic auth.
 *
 * Keep this list prefix-based where a whole tree is public: a stale exact-match
 * list is what made /deterministic (and its data API) answer 401 with a
 * `WWW-Authenticate: Basic` challenge to anonymous visitors, so browsers showed
 * the admin login dialog on every page load (Next prefetches the nav links).
 */
const PUBLIC_PAGES = new Set(['/', '/scenarios', '/deterministic', '/live']);
const PUBLIC_API_PREFIXES = ['/api/public/'];
const PUBLIC_ASSET_PREFIXES = ['/_next/', '/data/'];
const PUBLIC_ROOT_FILES = new Set([
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
  '/manifest.webmanifest',
]);

export function isPublicPath(pathname: string): boolean {
  if (PUBLIC_PAGES.has(pathname)) return true;
  if (PUBLIC_ROOT_FILES.has(pathname)) return true;
  if (PUBLIC_API_PREFIXES.some((prefix) => pathname === prefix.slice(0, -1) || pathname.startsWith(prefix))) return true;
  return PUBLIC_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();
  return authorizeAdmin(request.headers, request.method) ?? NextResponse.next();
}
