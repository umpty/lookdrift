import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { cleanEnvironment } from './browsers.ts';
import type { BrowserName } from './settings.ts';

const stackLine = /^\s+at \S/;

/** Installs the browsers with the installer of Playwright, and passes on what it says. Returns whether it worked. */
export async function setup(
  browsers: readonly BrowserName[],
  system: boolean,
  say: (line: string) => void,
): Promise<boolean> {
  const own = dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'));
  const args = ['install', '--only-shell', ...(system ? ['--with-deps'] : []), ...browsers];
  const child = spawn(process.execPath, [join(own, 'cli.js'), ...args], {
    env: cleanEnvironment(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr]) {
    createInterface(stream).on('line', (line) => {
      if (!stackLine.test(line)) {
        say(line);
      }
    });
  }
  const [status] = await once(child, 'close');
  return status === 0;
}
