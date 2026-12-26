import { addressIn, pathIn } from './address.ts';
import type { Browsers } from './browsers.ts';
import { Cache } from './cache.ts';
import { compare } from './compare.ts';
import { redact } from './credentials.ts';
import { helpFrom } from './elements.ts';
import type { Box, Link } from './inpage.ts';
import { UsageError } from './options.ts';
import { decodePng, type Picture } from './png.ts';
import type { Rect } from './rect.ts';
import type { Robots } from './robots.ts';
import type { BrowserName, Look, Settings } from './settings.ts';
import { type Credentials, NotAPage, type Shot, TakeError, take } from './take.ts';
import { within } from './within.ts';

/** A picture of a page, with the areas that change by themselves. */
export interface Taken {
  readonly file: Buffer;
  readonly unsteady: readonly Rect[];
  readonly elements: readonly Box[];
  readonly notes: readonly string[];
}

/** What came of asking for a page. */
export type Visit =
  | { readonly kind: 'taken'; readonly taken: Taken; readonly links: readonly Link[] }
  | { readonly kind: 'missing' }
  | { readonly kind: 'elsewhere'; readonly reason: string }
  | { readonly kind: 'failed'; readonly reason: string };

/** One of the two things that are compared. */
export interface Side {
  /** How often it is worth to look again. */
  readonly patience: number;
  visit(path: string, look: Look): Promise<Visit>;
  /** Looks again with nothing kept from the times before. `round` counts from 1. */
  again(path: string, look: Look, round: number): Promise<Visit>;
}

/** Where two takes of one page differ, as places in the first. */
export function rectsOf(
  before: Picture,
  after: Picture,
  boxesBefore: readonly Box[],
  boxesAfter: readonly Box[],
): Rect[] {
  const help = helpFrom(before, after, boxesBefore, boxesAfter);
  return compare(before, after, help).map((change) => change.before);
}

const mostFresh = 8;
/** More than a picture may take by its own limits, so that only a browser that hangs gets here. */
const longest = 180_000;
const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

export interface Place {
  readonly browsers: Browsers;
  readonly settings: Settings;
  readonly site: URL;
  readonly robots: Robots;
  readonly credentials: Credentials | undefined;
  /** A folder gives the same files every time. */
  readonly isFolder: boolean;
}

/** A site that is running, or a folder that is served. */
export class LiveSide implements Side {
  readonly patience: number;
  readonly #at: Place;
  readonly #caches = new Map<BrowserName, Cache>();
  readonly #fresh = new Map<string, Cache>();
  #turn: Promise<unknown> = Promise.resolve();

  constructor(place: Place) {
    this.#at = place;
    this.patience = place.isFolder ? 1 : 3;
  }

  mayHaveDark(browser: BrowserName): boolean {
    return this.#caches.get(browser)?.mayHaveDark() ?? true;
  }

  visit(path: string, look: Look): Promise<Visit> {
    const cache = this.#caches.get(look.browser) ?? new Cache();
    this.#caches.set(look.browser, cache);
    return this.#look(path, look, cache);
  }

  again(path: string, look: Look, round: number): Promise<Visit> {
    const key = `${round} ${look.browser} ${path}`;
    const cache = this.#fresh.get(key) ?? new Cache();
    this.#fresh.set(key, cache);
    for (const old of [...this.#fresh.keys()].slice(0, -mostFresh)) {
      this.#fresh.delete(old);
    }
    return this.#look(path, look, cache);
  }

  /** The same site with nothing kept of it. */
  afresh(): LiveSide {
    return new LiveSide(this.#at);
  }

  async #look(path: string, look: Look, cache: Cache): Promise<Visit> {
    const { browsers, settings, site, credentials } = this.#at;
    const address = addressIn(path, site);
    if (!address) {
      return { kind: 'failed', reason: 'it is not a path of the site' };
    }
    await this.#wait();
    const browser = await browsers.get(look.browser);
    try {
      const target = { address, site, ...(credentials && { credentials }) };
      const shot = await within(longest, take(browser, look, settings, target, cache));
      if (!shot) {
        browsers.replace(look.browser, browser);
        throw new TakeError('the browser does not answer any more');
      }
      return this.#judge(shot, address);
    } catch (error) {
      if (error instanceof UsageError) {
        throw error;
      }
      if (error instanceof NotAPage) {
        return { kind: 'missing' };
      }
      if (error instanceof TakeError) {
        return { kind: 'failed', reason: error.message };
      }
      const [reason = ''] = String(error).split('\n', 1);
      return { kind: 'failed', reason: `the browser stopped: ${redact(reason, credentials)}` };
    }
  }

  #judge(shot: Shot, asked: URL): Visit {
    const address = new URL(shot.address);
    if (shot.status === 404 || shot.status === 410) {
      return { kind: 'missing' };
    }
    if (shot.status >= 400) {
      return { kind: 'failed', reason: `the site answers with status ${shot.status}` };
    }
    if (address.origin !== this.#at.site.origin) {
      return { kind: 'elsewhere', reason: `leads to ${address.origin}` };
    }
    const notes = shot.notes.map((note) => note.replaceAll(`${this.#at.site.origin}/`, '/'));
    if (address.pathname !== asked.pathname) {
      const inside = address.pathname.startsWith(this.#at.site.pathname);
      const path = inside ? pathIn(address, this.#at.site).split('?', 1)[0] : address.pathname;
      notes.push(`leads to ${path}`);
    }
    const file = shot.files.at(-1);
    if (!file) {
      return { kind: 'failed', reason: 'the browser gave no picture' };
    }
    const [last, ...others] = shot.files.map((one) => decodePng(one)).reverse();
    const unsteady = last
      ? others.flatMap((other) => rectsOf(last, other, shot.elements, shot.elements))
      : [];
    return {
      kind: 'taken',
      taken: { file, unsteady, elements: shot.elements, notes },
      links: shot.links,
    };
  }

  /** Keeps the distance between visits that the site asks for. */
  async #wait(): Promise<void> {
    const { delay } = this.#at.robots;
    if (delay > 0) {
      const turn = this.#turn;
      this.#turn = turn.then(() => pause(delay * 1000));
      await turn;
    }
  }
}
