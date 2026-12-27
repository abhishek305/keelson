import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { startApp } from '../test/helpers.js';

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try { return require('playwright'); } catch { /* fall back to the global install */ }
  return require(`${execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()}/playwright`);
}

/** Starts the app on a fresh database and opens it in Chromium. */
export async function openApp({ user } = {}) {
  const app = await startApp();
  const browser = await loadPlaywright().chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(app.url);
  await page.getByTestId('order-row').first().waitFor();
  if (user) {
    await page.getByTestId('user').selectOption(user);
    await page.waitForLoadState('networkidle');
  }
  return { ...app, page, close: async () => { await browser.close(); await app.close(); } };
}
