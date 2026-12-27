import { appendFile, readFile } from 'node:fs/promises';
import type { Browser, BrowserContext } from 'playwright-core';
import { Browsers } from '../src/browsers.ts';
import { comparePage, type Outcome } from '../src/comparison.ts';
import { settle } from '../src/pages.ts';
import { everything } from '../src/robots.ts';
import { visitTwice } from '../src/session.ts';
import { type BrowserName, browserNames, looks, type Settings } from '../src/settings.ts';
import { LiveSide } from '../src/side.ts';
import { Veil } from '../src/veil.ts';
import { type Mutation, mutate, mutations } from './mutate.ts';

/** Starts browsers that change every page a little before its picture is taken. */
class ChangingBrowsers extends Browsers {
  readonly #kind: Mutation;
  readonly #banner: number;
  readonly #inner: Browsers;
  changed = 0;

  constructor(inner: Browsers, kind: Mutation, banner: number) {
    super();
    this.#inner = inner;
    this.#kind = kind;
    this.#banner = banner;
  }

  override async get(name: BrowserName): Promise<Browser> {
    const browser = await this.#inner.get(name);
    const newContext: Browser['newContext'] = async (options) => {
      const context: BrowserContext = await browser.newContext(options);
      const close = context.close.bind(context);
      context.close = async (reason) => {
        const page = context.pages()[0];
        const done = await page?.evaluate(() => Reflect.get(window, 'mutated')).catch(() => false);
        this.changed += done === true ? 1 : 0;
        await close(reason);
      };
      const addInitScript = context.addInitScript.bind(context);
      const { clock } = context;
      const pauseAt = clock.pauseAt.bind(clock);
      clock.pauseAt = async (time) => {
        await pauseAt(time);
        await addInitScript(mutate, { kind: this.#kind, banner: this.#banner });
      };
      return context;
    };
    return new Proxy(browser, {
      get: (target, key) => {
        const value: unknown = key === 'newContext' ? newContext : Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }
}

const [part = '1/1', chosen = browserNames.join(), out = 'noise.jsonl'] = process.argv.slice(2);
const [index = 1, parts = 1] = part.split('/').map(Number);
const list = await readFile(new URL('pages.txt', import.meta.url), 'utf8');
const addresses = list.split('\n').filter((line, at) => line !== '' && at % parts === index - 1);
const settings: Settings = {
  browsers: browserNames.filter((name) => chosen.split(',').includes(name)),
  widths: [390, 1440],
  schemes: ['light', 'dark'],
  locale: 'en-US',
  hide: [],
  notices: false,
  time: Date.now(),
};

async function record(entry: Record<string, unknown>, outcome: Outcome): Promise<void> {
  const found = outcome.kind === 'compared' ? outcome.changes : [];
  const beside = found.filter(({ element }) => !element.includes('lookdrift-banner'));
  const area = beside.reduce((sum, { after }) => sum + after.width * after.height, 0);
  const summary =
    outcome.kind === 'compared'
      ? {
          changes: found.length,
          beside: beside.length,
          area,
          unsteady: outcome.unsteady,
          notes: outcome.notes,
          found,
        }
      : outcome;
  const line = JSON.stringify({ ...entry, ...summary, kind: outcome.kind });
  await appendFile(out, `${line}\n`);
  process.stdout.write(`${line.slice(0, 400)}\n`);
}

const browsers = new Browsers();
for (const [number, address] of addresses.entries()) {
  const given = new URL(address);
  const url = new URL(given.pathname + given.search, (await settle(given)) ?? given);
  const site = new URL('/', url);
  const path = url.pathname + url.search;
  const kindOf = { credentials: undefined, isFolder: false, hasOtherNames: false };
  const place = { settings, site, robots: everything, veil: new Veil(), ...kindOf };
  const side = () => new LiveSide({ ...place, browsers });
  const [before, after] = [side(), side()];
  for (const look of looks(settings)) {
    const start = performance.now();
    const visits = [
      await visitTwice(before, path, look),
      await visitTwice(after, path, look),
    ] as const;
    const took = Math.round((performance.now() - start) / 2);
    const outcome = await comparePage(before, after, path, look, visits);
    await record({ address, ...look, took, test: 'same' }, outcome);
    const turn = number + index;
    const chosenLook =
      look.scheme === 'light' &&
      look.browser === settings.browsers[turn % settings.browsers.length] &&
      look.width === settings.widths[Math.floor(turn / 3) % settings.widths.length];
    if (chosenLook && outcome.kind === 'compared') {
      // The same changes again below a banner that moves everything by part of a pixel.
      const height = 30 + ((number * 37) % 120) + ((number * 13) % 16) / 16;
      const all = [0, height].flatMap((banner) => mutations.map((kind) => ({ kind, banner })));
      for (const { kind, banner } of all.filter((one) => one.kind !== 'none' || one.banner > 0)) {
        const changing = new ChangingBrowsers(browsers, kind, banner);
        const other = new LiveSide({ ...place, browsers: changing });
        const pair = [visits[0], await other.visit(path, look)] as const;
        const result = await comparePage(before, other, path, look, pair);
        await record(
          { address, ...look, test: kind, banner, changed: changing.changed > 0 },
          result,
        );
      }
    }
  }
}
await browsers.close();
