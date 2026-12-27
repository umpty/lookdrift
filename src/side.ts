import { addressIn, pathIn } from './address.ts';
import type { Browsers } from './browsers.ts';
import { Cache } from './cache.ts';
import { type Change, compare } from './compare.ts';
import { helpFrom, type Proof, type View } from './elements.ts';
import type { Box, Link } from './inpage.ts';
import { type Named, nameAreas } from './naming.ts';
import { UsageError } from './options.ts';
import { decodePng } from './png.ts';
import type { Robots } from './robots.ts';
import type { BrowserName, Look, Settings } from './settings.ts';
import {
  type Credentials,
  NotAPage,
  type Nudge,
  type Nudged,
  type Shot,
  TakeError,
  take,
} from './take.ts';
import type { Veil } from './veil.ts';
import { within } from './within.ts';

/** A picture of a page, with the areas that change by themselves. */
export interface Taken {
  readonly file: Buffer;
  readonly unsteady: readonly Named[];
  readonly elements: readonly Box[];
  /** The rows of the page itself. Below it is what was hidden in parts that scroll. */
  readonly page: number;
  /** Whether the page is as high as its window. */
  readonly fills: boolean;
  /** Whether most of the page did not fit in the picture. */
  readonly isPartial: boolean;
  readonly notes: readonly string[];
  /** The path of the other page that was shown instead of the one that was asked for. */
  readonly leads?: string;
  readonly nudged?: readonly Nudged[];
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
  visit(path: string, look: Look, nudge?: Nudge): Promise<Visit>;
  /**
   * Looks again with nothing kept from the times before. `round` counts from 1. With `nudge` the
   * page is also taken after it was moved.
   */
  again(path: string, look: Look, round: number, nudge?: Nudge): Promise<Visit>;
}

/** What differs between two takes of one page. */
export function drift(before: View, after: View, proofs: readonly Proof[]): Change[] {
  return compare(before.picture, after.picture, helpFrom(before, after, proofs));
}

/** The pictures of a take after it was moved. */
export function proofsOf({ nudged = [] }: Taken): Proof[] {
  return nudged.map(({ file, still, ...view }) => ({
    ...view,
    picture: decodePng(file),
    still: still.map(([x, y, width, height]) => ({ x, y, width, height })),
  }));
}

const plainName = (name: string) => name.replace(/(\/index)?\.html?$|\/$/, '');

/** The other addresses under which hosts show the page of one file, such as `/a.html`, `/a` and `/a/`. */
export function otherNames(path: string): string[] {
  const [name = '', query] = path.split(/(?=\?)/, 2);
  const plain = plainName(name);
  if (plain === '') {
    return [];
  }
  return [plain, `${plain}/`, `${plain}.html`]
    .filter((one) => one !== name)
    .map((one) => `${one}${query ?? ''}`);
}

const longestName = 60;
const longestNote = 300;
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
  readonly veil: Veil;
  /** A folder gives the same files every time. */
  readonly isFolder: boolean;
  /** Whether a page that is not there may be there under another name of the same file. */
  readonly hasOtherNames: boolean;
}

/** A site that is running, or a folder that is served. */
export class LiveSide implements Side {
  readonly patience: number;
  readonly #at: Place;
  readonly #caches = new Map<BrowserName, Cache>();
  readonly #fresh = new Map<string, Cache>();
  readonly #names = new Map<string, string>();
  #turn: Promise<unknown> = Promise.resolve();

  constructor(place: Place) {
    this.#at = place;
    this.patience = place.isFolder ? 1 : 3;
  }

  async visit(path: string, look: Look, nudge?: Nudge): Promise<Visit> {
    const cache = this.#caches.get(look.browser) ?? new Cache();
    this.#caches.set(look.browser, cache);
    const visit = await this.#look(this.#names.get(path) ?? path, look, cache, nudge);
    if (visit.kind !== 'missing' || !this.#at.hasOtherNames || this.#names.has(path)) {
      return visit;
    }
    for (const name of otherNames(path)) {
      const other = await this.#look(name, look, cache, nudge);
      if (other.kind !== 'missing') {
        this.#names.set(path, name);
        return other;
      }
    }
    return visit;
  }

  again(path: string, look: Look, round: number, nudge?: Nudge): Promise<Visit> {
    const key = `${round} ${look.browser} ${path}`;
    const cache = this.#fresh.get(key) ?? new Cache();
    this.#fresh.set(key, cache);
    for (const old of [...this.#fresh.keys()].slice(0, -mostFresh)) {
      this.#fresh.delete(old);
    }
    return this.#look(this.#names.get(path) ?? path, look, cache, nudge);
  }

  /** The same site with nothing kept of it. */
  afresh(): LiveSide {
    return new LiveSide(this.#at);
  }

  async #look(path: string, look: Look, cache: Cache, nudge?: Nudge): Promise<Visit> {
    const { browsers, settings, site, credentials, veil } = this.#at;
    const address = addressIn(path, site);
    if (!address) {
      return { kind: 'failed', reason: 'it is not a path of the site' };
    }
    await this.#wait();
    const browser = await browsers.get(look.browser);
    try {
      const target = { address, site, ...(credentials && { credentials }) };
      const shot = await within(longest, take(browser, look, settings, target, cache, nudge));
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
      return { kind: 'failed', reason: veil.text(`the browser stopped: ${reason}`) };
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
    const { veil, site } = this.#at;
    // A secret is taken out before anything is cut, because a part of it would not be known.
    const clean = (text: string, most: number) => veil.text(text).slice(0, most);
    const notes = shot.notes.map((note) =>
      clean(note.replaceAll(`${site.origin}/`, '/'), longestNote),
    );
    const clear = (boxes: readonly Box[]) =>
      boxes.map(([x, y, width, height, name, content]): Box => {
        return [x, y, width, height, clean(name, longestName), content];
      });
    const other = address.pathname !== asked.pathname;
    const inside = address.pathname.startsWith(site.pathname);
    const [ended = ''] = (inside ? pathIn(address, site) : address.pathname).split('?', 1);
    if (other) {
      notes.push(clean(`leads to ${ended}`, longestNote));
    }
    const [wanted = ''] = pathIn(asked, site).split('?', 1);
    const isOtherPage =
      other && (!inside || plainName(wanted).toLowerCase() !== plainName(ended).toLowerCase());
    const file = shot.files.at(-1);
    if (!file) {
      return { kind: 'failed', reason: 'the browser gave no picture' };
    }
    const elements = clear(shot.elements);
    const { page, fills, isPartial } = shot;
    const views = shot.files.map((one) => ({
      ...{ picture: decodePng(one), elements, page, fills },
    }));
    const [last, ...others] = views.reverse();
    const moving = last ? others.flatMap((one) => drift(last, one, [])) : [];
    const unsteady = nameAreas(
      elements,
      moving.map(({ before }) => before),
    );
    const nudged = shot.nudged.map((one) => ({ ...one, elements: clear(one.elements) }));
    const leads = isOtherPage ? { leads: veil.text(ended) } : {};
    return {
      kind: 'taken',
      taken: { file, unsteady, elements, page, fills, isPartial, notes, nudged, ...leads },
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
