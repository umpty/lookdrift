import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { BrowserName } from './settings.ts';

/** Installs the browsers with the installer of Playwright. Returns whether it worked. */
export async function setup(browsers: readonly BrowserName[], system: boolean): Promise<boolean> {
  const own = dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'));
  const args = ['install', '--only-shell', ...(system ? ['--with-deps'] : []), ...browsers];
  const child = spawn(process.execPath, [join(own, 'cli.js'), ...args], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const [status] = await once(child, 'close');
  return status === 0;
}
