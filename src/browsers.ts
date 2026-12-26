import type { Browser } from 'playwright-core';
import type { BrowserName } from './settings.ts';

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
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
        ...(name === 'chromium' && { args: ['--blink-settings=imageAnimationPolicy=2'] }),
        ...(name === 'firefox' && { firefoxUserPrefs: { 'image.animation_mode': 'none' } }),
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
