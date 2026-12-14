import { chromium, type FullConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import * as path from 'node:path';
import { signIn } from './helpers';

/** Logged-in browser state shared by the authenticated specs. */
export const ADMIN_STATE = path.join(__dirname, '.auth', 'admin.json');

/**
 * Runs ONCE before all workers: performs first-run setup (fresh DB) or login,
 * and saves the session. Previously every test did this itself, and with
 * fullyParallel two workers could both try to create the first admin (the
 * second was rejected; retries hid the flake).
 */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL ?? process.env.E2E_BASE_URL ?? 'http://localhost:3000';
  mkdirSync(path.dirname(ADMIN_STATE), { recursive: true });
  // PW_CHROMIUM_PATH: optional system Chromium (when Playwright's own build isn't installed).
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ baseURL });
    await signIn(page);
    await page.context().storageState({ path: ADMIN_STATE });
  } finally {
    await browser.close();
  }
}
