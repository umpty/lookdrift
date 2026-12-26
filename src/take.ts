import type { Browser, BrowserContext, Page, Request, Route } from 'playwright-core';
import type { Cache } from './cache.ts';
import { firstFrame } from './gif.ts';
import * as inpage from './inpage.ts';
import { isAdvert, isCounter, notices } from './noise.ts';
import { UsageError } from './options.ts';
import { mostPixels } from './png.ts';
import type { Look, Settings } from './settings.ts';

/** What a site asks for before it shows its pages. It is only sent to the site itself. */
export interface Credentials {
  readonly user?: { readonly name: string; readonly password: string };
  readonly cookies: Readonly<Record<string, string>>;
}

export interface Shot {
  readonly status: number;
  /** The address the page ended on. */
  readonly address: string;
  readonly files: readonly Buffer[];
  readonly elements: readonly inpage.Box[];
  readonly links: readonly inpage.Link[];
  readonly notes: readonly string[];
}

/** The page could not be photographed. The message is for people. */
export class TakeError extends Error {}

/** The address leads to something that is not a page. */
export class NotAPage extends Error {}

const tallest = 30_000;
const widest = 3;
const mostElements = 6000;
const second = 1000;
const openTime = 30 * second;
const loadTime = 15 * second;
const quietTime = 8 * second;
const drawTime = 3 * second;
const frameTime = 5 * second;
const wholeTime = 90 * second;
const settled = 150;
const steadyTries = 8;
const mostHops = 4;
const scrollTime = 100;
const firstTime = [50, second];
const restTime = [second, 3 * second, 5 * second];

function windowHeight(width: number): number {
  if (width < 600) {
    return 844;
  }
  return width < 1100 ? 1180 : 900;
}

const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

/** Resolves to undefined when the time is up. What was asked for goes on, and its failure is of no interest any more. */
async function within<T>(time: number, work: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), time);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
    work.catch(() => undefined);
  }
}

/** Follows the requests of a page. */
class Traffic {
  readonly #open = new Set<Request>();
  readonly broken = new Set<string>();
  /** What was refused on purpose and belongs to the page. */
  readonly refused = new Set<string>();
  #changed = Date.now();

  constructor(page: Page) {
    const lasting = new Set(['eventsource', 'websocket', 'ping', 'media']);
    page.on('request', (request) => {
      if (!lasting.has(request.resourceType())) {
        this.#open.add(request);
        this.#changed = Date.now();
      }
    });
    page.on('requestfinished', (request) => this.#done(request));
    page.on('requestfailed', (request) => {
      this.#done(request);
      if (!isBlocked(request)) {
        this.#report(request);
      } else if (isAdvert(hostOf(request))) {
        this.refused.add('advertisements left out');
      }
    });
    page.on('response', (response) => {
      if (response.status() >= 400) {
        this.#report(response.request());
      }
    });
  }

  #done(request: Request): void {
    this.#open.delete(request);
    this.#changed = Date.now();
  }

  #report(request: Request): void {
    if (['stylesheet', 'script', 'image', 'font'].includes(request.resourceType())) {
      this.broken.add(request.url().split(/[?#]/, 1)[0]?.slice(0, 300) ?? '');
    }
  }

  /** Waits until nothing was asked for in a while, but not for ever. */
  async quiet(): Promise<void> {
    const end = Date.now() + quietTime;
    while (Date.now() < end && (this.#open.size > 0 || Date.now() - this.#changed < settled)) {
      await pause(50);
    }
    this.#open.clear();
  }
}

function hostOf(request: Request): string {
  return URL.parse(request.url())?.hostname ?? '';
}

function isBlocked(request: Request): boolean {
  const host = hostOf(request);
  return ['media', 'ping'].includes(request.resourceType()) || isAdvert(host) || isCounter(host);
}

async function openContext(
  browser: Browser,
  look: Look,
  settings: Settings,
  site: URL,
  credentials: Credentials | undefined,
): Promise<BrowserContext> {
  const { user, cookies = {} } = credentials ?? {};
  const context = await browser.newContext({
    viewport: { width: look.width, height: windowHeight(look.width) },
    colorScheme: look.scheme,
    reducedMotion: 'reduce',
    locale: settings.locale,
    timezoneId: 'UTC',
    serviceWorkers: 'block',
    acceptDownloads: false,
    ...(user && {
      httpCredentials: { username: user.name, password: user.password, origin: site.origin },
    }),
  });
  await context.addCookies(
    Object.entries(cookies).map(([name, value]) => ({ name, value, url: site.origin })),
  );
  await context.clock.install({ time: settings.time });
  await context.clock.pauseAt(settings.time + 1);
  await context.addInitScript(inpage.tame);
  return context;
}

/**
 * Time stands still for a page unless this lets it run, so that clocks, slides and everything else
 * that waits is at the same point in every picture, however long the page took to load.
 */
class PageTime {
  readonly #page: Page;
  readonly #traffic: Traffic;
  /** Whether the page was too slow, so that its picture may be of another moment. */
  isBehind = false;

  constructor(page: Page, traffic: Traffic) {
    this.#page = page;
    this.#traffic = traffic;
  }

  /** Lets time run, but no longer than it really takes. */
  async pass(step: number): Promise<void> {
    const work = this.#page.clock.runFor(step).then(() => true);
    this.isBehind ||= (await within(quietTime, work)) === undefined;
  }

  /** Lets time run, and waits for what the page asks for meanwhile. */
  async run(steps: readonly number[]): Promise<void> {
    for (const step of steps) {
      await this.pass(step);
      await within(frameTime, this.#page.evaluate(inpage.frame));
      await this.#traffic.quiet();
    }
  }
}

async function showAll(page: Page, time: PageTime, width: number): Promise<number> {
  await page.evaluate(inpage.hurry);
  const step = windowHeight(width);
  for (let top = 0; top < tallest; top += step) {
    const more = await page.evaluate(inpage.scrollDown, top);
    await within(frameTime, page.evaluate(inpage.frame));
    await time.pass(scrollTime);
    if (!more) {
      break;
    }
  }
  await time.run([scrollTime]);
  await page.evaluate(inpage.rest);
  await time.run([scrollTime]);
  await within(drawTime, page.evaluate(inpage.drawn));
  return page.evaluate(inpage.hiddenHeight);
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/** The part of a page that fits in a picture. */
function pictureSize({ width, height }: Size, look: Look): Size {
  const wide = Math.min(widest * look.width, Math.max(width, look.width));
  return { width: wide, height: Math.min(height, tallest, Math.floor(mostPixels / wide)) };
}

async function steadyPictures(page: Page, look: Look): Promise<Buffer[]> {
  const files: Buffer[] = [];
  for (let attempt = 0; attempt < steadyTries; attempt++) {
    const { width, height } = pictureSize(await page.evaluate(inpage.size), look);
    const file = await page.screenshot({
      fullPage: true,
      clip: {
        x: 0,
        y: 0,
        width,
        height,
      },
      animations: 'disabled',
      caret: 'hide',
      timeout: openTime,
    });
    if (files.at(-1)?.equals(file)) {
      return [file];
    }
    files.push(file);
    await pause(100 * attempt);
  }
  return files;
}

/** Takes out what the user and the settings leave out, and says what that was. */
async function hideParts(page: Page, settings: Settings): Promise<string[]> {
  const parts = new Set<string>();
  for (const frame of settings.hide.length > 0 ? page.frames() : []) {
    const { wrong, found } = await frame.evaluate(inpage.hide, settings.hide).catch((error) => {
      if (frame === page.mainFrame()) {
        throw error;
      }
      return { wrong: [], found: [] };
    });
    if (wrong[0] !== undefined) {
      throw new UsageError(`--hide takes a CSS selector, not '${wrong[0]}'`);
    }
    for (const selector of found) {
      parts.add(`hidden: ${selector}`);
    }
  }
  const seen = settings.notices ? [] : await page.evaluate(inpage.seen, notices);
  await page.evaluate(
    inpage.hide,
    seen.map((name) => notices[name] ?? ''),
  );
  return [...parts, ...seen.map((name) => `cookie notice of ${name} hidden`)];
}

/** Opens a page the way a new visitor does and takes its picture. More than one file means that it never held still. */
export async function take(
  browser: Browser,
  look: Look,
  settings: Settings,
  target: { readonly address: URL; readonly site: URL; readonly credentials?: Credentials },
  cache: Cache,
): Promise<Shot> {
  const context = await openContext(browser, look, settings, target.site, target.credentials);
  try {
    const page = await context.newPage();
    context.on('page', (other) => {
      other.close().catch(() => undefined);
    });
    const traffic = new Traffic(page);
    const keeping: Promise<void>[] = [];
    page.on('response', (response) => {
      keeping.push(cache.keep(response).catch(() => undefined));
    });
    await context.route('**/*', async (route) => {
      if (isBlocked(route.request())) {
        await route.abort();
      } else if (look.browser === 'webkit' && isGif(route.request())) {
        await answerStill(route);
      } else if (!(await cache.answer(route))) {
        await route.continue();
      }
    });
    const work = photograph(page, traffic, look, settings, target.address);
    const shot = await within(wholeTime, work);
    if (!shot) {
      throw new TakeError(`the page was not done after ${wholeTime / second} seconds`);
    }
    await within(quietTime, Promise.all(keeping));
    return shot;
  } finally {
    await within(quietTime, context.unrouteAll({ behavior: 'ignoreErrors' }));
    await within(quietTime, context.close());
  }
}

function isGif(request: Request): boolean {
  return request.method() === 'GET' && /\.gif$/i.test(URL.parse(request.url())?.pathname ?? '');
}

/** The other browsers have a setting that keeps moving pictures still. WebKit has none. */
async function answerStill(route: Route): Promise<void> {
  try {
    const response = await route.fetch({ timeout: loadTime });
    await route.fulfill({ response, body: firstFrame(await response.body()) });
  } catch {
    await route.continue();
  }
}

async function open(page: Page, address: URL): Promise<number> {
  let response: Awaited<ReturnType<Page['goto']>>;
  try {
    response = await page.goto(address.href, { waitUntil: 'domcontentloaded', timeout: openTime });
  } catch (error) {
    const reason = String(error).split('\n', 1)[0] ?? '';
    if (/download is starting/i.test(reason)) {
      throw new NotAPage('a file to download', { cause: error });
    }
    throw new TakeError(explainFailure(reason), { cause: error });
  }
  const type = (await response?.headerValue('content-type')) ?? 'text/html';
  if (!/html/i.test(type)) {
    throw new NotAPage(type);
  }
  return response?.status() ?? 200;
}

function explainFailure(reason: string): string {
  if (/timeout/i.test(reason)) {
    return `no answer within ${openTime / second} seconds`;
  }
  if (/refused|could not connect/i.test(reason)) {
    return 'connection refused';
  }
  if (/name_not_resolved|unknown_host|resolve host/i.test(reason)) {
    return 'the name of the site does not exist';
  }
  if (/cert|ssl|tls/i.test(reason)) {
    return 'the certificate is not trusted';
  }
  const [code] = /\b(?:net::ERR|NS_ERROR)_\w+/.exec(reason) ?? [];
  return `the browser could not open it${code ? ` (${code})` : ''}`;
}

async function photograph(
  page: Page,
  traffic: Traffic,
  look: Look,
  settings: Settings,
  address: URL,
): Promise<Shot> {
  const status = await open(page, address);
  for (let hops = 0; hops < mostHops; hops++) {
    try {
      return { status, ...(await portray(page, traffic, look, settings)) };
    } catch (error) {
      // A page may send its visitor on with a script, at any moment.
      if (!/context was destroyed|because of a navigation/i.test(String(error))) {
        throw error;
      }
    }
  }
  throw new TakeError('the page keeps going to other addresses');
}

async function portray(
  page: Page,
  traffic: Traffic,
  look: Look,
  settings: Settings,
): Promise<Omit<Shot, 'status'>> {
  const notes: string[] = [];
  await page.waitForLoadState('load', { timeout: loadTime }).catch(() => {
    notes.push('still loading after 15 s');
  });
  const time = new PageTime(page, traffic);
  await traffic.quiet();
  await time.run(firstTime);
  const more = await showAll(page, time, look.width);
  if (more > 0) {
    const height = Math.min(tallest, windowHeight(look.width) + more);
    await page.setViewportSize({ width: look.width, height });
    await showAll(page, time, look.width);
  }
  await time.run(restTime);
  await within(drawTime, page.evaluate(inpage.drawn));
  if (time.isBehind) {
    notes.push('the scripts of the page were too slow to finish');
  }
  notes.push(...(await hideParts(page, settings)));
  const files = await steadyPictures(page, look);
  const whole = await page.evaluate(inpage.size);
  const { height } = pictureSize(whole, look);
  if (whole.height > height) {
    notes.push(`cut off at ${height} pixels`);
  }
  const elements = await page.evaluate(inpage.elements, mostElements);
  if (elements.length === 0 && !(await page.evaluate(inpage.hasText))) {
    notes.push('there is nothing to see');
  }
  if (await page.evaluate(inpage.hasFilm)) {
    notes.push('film not played');
  }
  notes.push(...traffic.refused);
  notes.push(...[...traffic.broken].map((broken) => `not loaded: ${broken}`));
  return {
    address: page.url(),
    files,
    elements,
    links: await page.evaluate(inpage.links),
    notes,
  };
}
