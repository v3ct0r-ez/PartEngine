/**
 * Stages the API + web production bundles for electron-builder.
 *
 * The API is staged by `pnpm deploy` (run by the workflow BEFORE this script),
 * which produces a self-contained node_modules with all transitive deps — the
 * cpSync-of-pnpm-symlinks approach was incomplete (missing peers like
 * @prisma/engines and the generated client). This script then:
 *   1. copies the generated Prisma client (.prisma) into the deployed API
 *      node_modules — `prisma generate` writes it into the pnpm store, and
 *      `pnpm deploy` doesn't carry generated (untracked) output;
 *   2. stages the Next.js standalone web bundle;
 *   3. removes our own sources: the installer is public, the code is not.
 *
 * Build order (see .github/workflows/desktop-release.yml):
 *   pnpm --filter @partengine/api prisma:generate
 *   pnpm --filter @partengine/api build
 *   pnpm --filter @partengine/web build
 *   pnpm --filter @partengine/api deploy --prod apps/desktop/staging/api
 *   node apps/desktop/scripts/prepare-bundles.mjs
 */
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sources from './sources.cjs';

function countSymlinks(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isSymbolicLink()) n++;
    else if (e.isDirectory()) {
      try {
        if (!lstatSync(full).isSymbolicLink()) n += countSymlinks(full);
      } catch {
        /* ignore */
      }
    }
  }
  return n;
}

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const staging = resolve(here, '..', 'staging');

function copy(from, to, label = '') {
  if (!existsSync(from)) {
    console.warn(`! missing ${from} — ${label || 'build the workspace first'}`);
    return false;
  }
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true, dereference: true });
  console.log(`✓ ${from} -> ${to}`);
  return true;
}

// 0) The compiled API (dist/) — pnpm deploy skips it because dist/ is
// gitignored, so copy it in explicitly. (prisma/ is carried by deploy.)
copy(join(repo, 'apps/api/dist'), join(staging, 'api/dist'), 'run the api build first');

// 1) Generated Prisma client (.prisma) → deployed API node_modules.
// Locate it robustly: under node-linker=hoisted it's at <repo>/node_modules/.prisma;
// otherwise it sits next to the resolved @prisma/client package.
let dotPrisma = join(repo, 'node_modules', '.prisma');
if (!existsSync(dotPrisma)) {
  try {
    const clientReal = realpathSync(join(repo, 'node_modules/@prisma/client'));
    dotPrisma = join(dirname(dirname(clientReal)), '.prisma');
  } catch {
    /* fall through to the warning below */
  }
}
if (!copy(dotPrisma, join(staging, 'api/node_modules/.prisma'), 'run prisma:generate first')) {
  console.warn('! Prisma client (.prisma) NOT staged — the API will fail at runtime');
}

// 2) Strip every node_modules/.bin directory from the API bundle.
// With node-linker=hoisted (see the deploy step) the only remaining symlinks are
// .bin shims, which the runtime never uses (we launch dist/main.js directly) and
// which would otherwise be dangling symlinks after the Windows copy.
function stripBinDirs(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.name === '.bin') rmSync(full, { recursive: true, force: true });
    else if (entry.isDirectory() && !entry.isSymbolicLink()) stripBinDirs(full);
  }
}
const apiNm = join(staging, 'api/node_modules');
if (existsSync(apiNm)) {
  stripBinDirs(apiNm);
  const left = countSymlinks(apiNm);
  console.log(`✓ stripped .bin dirs (remaining symlinks: ${left})`);
}

// 3) Web standalone bundle (self-contained Next server) + static/public.
copy(join(repo, 'apps/web/.next/standalone'), join(staging, 'web'));
copy(join(repo, 'apps/web/.next/static'), join(staging, 'web/apps/web/.next/static'));
copy(join(repo, 'apps/web/public'), join(staging, 'web/apps/web/public'));

// 4) `pnpm deploy` takes the whole API package along: sources, tests, configs.
// Only what runs is shipped (after-pack.cjs checks the finished package).
for (const extra of ['src', 'test', 'nest-cli.json', 'tsconfig.json', 'vitest.config.ts', 'pnpm-lock.yaml']) {
  rmSync(join(staging, 'api', extra), { recursive: true, force: true });
}
const removed = sources.find(staging);
for (const file of removed) rmSync(file);
console.log(`✓ no sources in the bundle (${removed.length} more files removed)`);

console.log('\nStaging complete. Now run: pnpm --filter @partengine/desktop dist:win');
