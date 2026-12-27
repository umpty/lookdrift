import type { Browser } from 'playwright-core';
import { variable } from './credentials.ts';
import type { BrowserName } from './settings.ts';

const chromiumSettings = [
  '--blink-settings=imageAnimationPolicy=2',
  // Whether letters are smoothed for the colours of a screen depends on what is behind them, and
  // changes when a page moves.
  '--disable-lcd-text',
];
const firefoxSettings = {
  'image.animation_mode': 'none',
  // All windows of Firefox share one history, so a link would change after another page was taken.
  'layout.css.visited_links_enabled': false,
};

/** A browser is not there or does not start. The message says what to do. */
export class BrowserError extends Error {}

function explain(name: BrowserName, reason: string): string {
  if (/Executable doesn't exist|npx playwright install/.test(reason)) {
    return `${name} is not installed. Install the browsers with: lookdrift setup`;
  }
  if (/missing dependencies|shared libraries|cannot open shared object/i.test(reason)) {
    return `${name} needs system packages that are missing. Install them with: lookdrift setup --with-deps`;
  }
  return `${name} does not start: ${reason.split('\n', 1)[0]}`;
}

/** What the browsers get to know of the environment: everything but the credentials. */
export function cleanEnvironment(): NodeJS.ProcessEnv {
  const { [variable]: _, ...others } = process.env;
  return others;
}

/** Starts each browser once, when it is needed for the first time, and again when it stopped by itself. */
export class Browsers {
  readonly #running = new Map<BrowserName, Promise<Browser>>();
  #closed = false;

  get(name: BrowserName): Promise<Browser> {
    const before = this.#running.get(name)?.catch(() => undefined) ?? Promise.resolve(undefined);
    const browser = before.then((old) => (old?.isConnected() ? old : this.#start(name)));
    this.#running.set(name, browser);
    return browser;
  }

  async #start(name: BrowserName): Promise<Browser> {
    if (this.#closed) {
      throw new BrowserError('the run was ended');
    }
    const { [name]: kind } = await import('playwright-core');
    const launch = (chromiumSandbox: boolean) =>
      kind.launch({
        chromiumSandbox,
        env: cleanEnvironment(),
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
        ...(name === 'chromium' && { args: chromiumSettings }),
        ...(name === 'firefox' && { firefoxUserPrefs: firefoxSettings }),
      });
    try {
      // Chromium does not start with its sandbox as root and where the system forbids it.
      return await launch(true).catch((error: unknown) => {
        if (/sandbox/i.test(String(error)) && name === 'chromium') {
          return launch(false);
        }
        throw error;
      });
    } catch (error) {
      throw new BrowserError(explain(name, String(error)), { cause: error });
    }
  }

  /** Gives up on a browser that hangs. The next one who asks gets a new one. */
  replace(name: BrowserName, hanging: Browser): void {
    const known = this.#running.get(name);
    known
      ?.then((browser) => {
        if (browser === hanging && this.#running.get(name) === known) {
          this.#running.delete(name);
        }
      })
      .catch(() => undefined);
    hanging.close().catch(() => undefined);
  }

  async close(): Promise<void> {
    this.#closed = true;
    const all = [...this.#running.values()];
    this.#running.clear();
    await Promise.allSettled(all.map(async (starting) => (await starting).close()));
  }
}
