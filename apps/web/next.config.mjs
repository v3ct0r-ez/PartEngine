import path from 'node:path';

const isDev = process.env.NODE_ENV !== 'production';
// API calls are same-origin (/api proxy); allow an explicit cross-origin API
// only if one is baked in at build time.
let apiOrigin = '';
try {
  if (process.env.NEXT_PUBLIC_API_URL) apiOrigin = new URL(process.env.NEXT_PUBLIC_API_URL).origin;
} catch {
  /* ignore malformed value */
}

/**
 * Content-Security-Policy: limits what an injected script could do (no remote
 * scripts, no exfiltration to other hosts, no framing). Next.js App Router
 * emits inline bootstrap scripts, hence 'unsafe-inline' for scripts; dev mode
 * additionally needs 'unsafe-eval' for fast refresh.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  `connect-src 'self'${apiOrigin ? ` ${apiOrigin}` : ''}${isDev ? ' ws: wss:' : ''}`,
  "frame-src 'self' blob: data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  // next/image is not used: switch the optimizer off so its endpoint (and the
  // image codecs behind it) isn't reachable.
  images: { unoptimized: true },
  // Attachments go through the /api proxy: Next cuts proxied bodies at 10 MB by
  // default, the API accepts files up to 50 MB.
  experimental: { middlewareClientMaxBodySize: '55mb' },
  output: 'standalone',
  // Trace from the monorepo root so the standalone bundle includes all
  // dependencies (incl. Next's own, e.g. styled-jsx) with a resolvable layout —
  // without this, pnpm-workspace tracing misses deps ("Cannot find module
  // 'styled-jsx/package.json'").
  outputFileTracingRoot: path.join(import.meta.dirname, '..', '..'),
  reactStrictMode: true,
  transpilePackages: ['@partengine/core'],
  // Proxy /api to the backend so the browser talks to the Next server
  // (same-origin) and Next forwards to the API. Target is baked at build time;
  // the desktop API runs on 47600 by default. Override with API_PROXY_TARGET.
  async rewrites() {
    const target = process.env.API_PROXY_TARGET || 'http://127.0.0.1:47600';
    return [{ source: '/api/:path*', destination: `${target}/api/:path*` }];
  },
  webpack: (config) => {
    // @partengine/core uses ESM-style ".js" import specifiers that point to ".ts"
    // sources; let webpack resolve them (tsc/esbuild already do).
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
    };
    return config;
  },
};

export default nextConfig;
