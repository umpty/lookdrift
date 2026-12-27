import { judgeLink, pathIn } from './address.ts';
import { ask, program } from './ask.ts';
import type { Link } from './inpage.ts';
import { everything, mayVisit, parseRobots, type Robots } from './robots.ts';
import { parseSitemap } from './sitemap.ts';
import type { Credentials } from './take.ts';

/** Why pages were left out, with their paths. */
export type LeftOut = Map<string, Set<string>>;

export const overLimit = (most: number) => `not visited, over the limit of ${most} pages`;

export function leaveOut(leftOut: LeftOut, reason: string, path: string): void {
  leftOut.set(reason, (leftOut.get(reason) ?? new Set()).add(path));
}

export interface Found {
  readonly paths: readonly string[];
  /** True when there was no sitemap, so that the links on the pages have to be followed. */
  readonly follow: boolean;
  readonly robots: Robots;
}

const mostSitemaps = 200;
const closedReason = 'not visited, not allowed by robots.txt';

/** Whether a site runs on this machine, so that its rules for visitors do not matter. */
export function isLocal({ hostname }: URL): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    /^127(\.\d+){3}$|\.localhost$/.test(hostname)
  );
}

const bare = (host: string) => host.replace(/^www\./, '');

/** Whether an address is the same site as before, under its other name or on a safe connection. */
export function isSameSite(end: URL, site: URL): boolean {
  const isSafe = end.protocol === site.protocol || end.protocol === 'https:';
  return isSafe && bare(end.hostname) === bare(site.hostname) && end.port === site.port;
}

/**
 * Where a site really is, when it sends its visitors from one of its names to the other or to a
 * safe connection. Undefined when it sends them to another site, and another port is one.
 */
export async function settle(site: URL, credentials?: Credentials): Promise<URL | undefined> {
  const end = (await ask(site, site, credentials))?.address ?? site;
  if (end.origin === site.origin) {
    return site;
  }
  return isSameSite(end, site) ? new URL(site.pathname, end) : undefined;
}

async function readSitemaps(
  site: URL,
  robots: Robots,
  credentials: Credentials | undefined,
  most: number,
): Promise<string[]> {
  const waiting = robots.sitemaps.flatMap((address) => URL.parse(address, site) ?? []);
  if (waiting.length === 0) {
    waiting.push(new URL('sitemap.xml', site), new URL('/sitemap.xml', site));
  }
  const seen = new Set<string>();
  const pages: string[] = [];
  for (const address of waiting) {
    const own = /^https?:$/.test(address.protocol);
    if (!own || seen.has(address.href) || seen.size >= mostSitemaps || pages.length > most) {
      continue;
    }
    seen.add(address.href);
    const answer = await ask(address, site, credentials);
    const sitemap = answer?.status === 200 ? parseSitemap(answer.body) : undefined;
    if (sitemap?.kind === 'index') {
      waiting.push(...sitemap.addresses.flatMap((next) => URL.parse(next, address) ?? []));
    } else {
      pages.push(...(sitemap?.addresses ?? []));
    }
  }
  return pages;
}

/** The addresses of a sitemap as they are on this site. A copy of a site often lists the addresses of the original. */
export function onSite(addresses: readonly string[], site: URL): URL[] {
  const urls = addresses.flatMap((address) => URL.parse(address, site) ?? []);
  if (urls.some(({ origin }) => origin === site.origin)) {
    return urls;
  }
  return urls.flatMap(({ pathname, search }) => URL.parse(pathname + search, site) ?? []);
}

/** Finds the pages of a site from its sitemap. Without one there is only the start page, and links to follow. */
export async function findPages(
  site: URL,
  options: {
    readonly credentials?: Credentials;
    readonly ignoreRobots: boolean;
    readonly most: number;
  },
  leftOut: LeftOut,
): Promise<Found> {
  const { credentials, ignoreRobots, most } = options;
  const answer = await ask(new URL('/robots.txt', site), site, credentials);
  const written = answer?.status === 200 ? parseRobots(answer.body, program) : everything;
  const free = ignoreRobots || isLocal(site);
  const robots = free ? { ...written, rules: [], delay: 0 } : written;
  const listed = onSite(await readSitemaps(site, robots, credentials, most), site);
  const paths = new Set(['/']);
  for (const url of listed) {
    const kind = judgeLink(url.href, site);
    if (kind === 'page' || kind === 'query') {
      if (mayVisit(robots, url.pathname + url.search)) {
        paths.add(pathIn(url, site));
      } else {
        leaveOut(leftOut, closedReason, pathIn(url, site));
      }
    }
  }
  return { paths: [...paths], follow: paths.size === 1, robots };
}

/** A path with the names in its query, and not their values. */
function withoutValues(path: string): string {
  const [name = '', query = ''] = path.split('?', 2);
  const keys = new Set([...new URLSearchParams(query).keys()]);
  return `${name}?${[...keys].map((key) => `${encodeURIComponent(key)}=...`).join('&')}`;
}

/** The pages that the links of a page lead to. */
export function follow(
  links: readonly Link[],
  site: URL,
  robots: Robots,
  leftOut: LeftOut,
): string[] {
  const paths = new Set<string>();
  for (const { address, acts } of links) {
    const url = URL.parse(address);
    const kind = acts ? 'acts' : judgeLink(address, site);
    if (!url || kind === 'elsewhere' || kind === 'file') {
      continue;
    }
    const path = pathIn(url, site);
    if (kind === 'acts') {
      leaveOut(leftOut, 'not visited, the link may do something', path);
    } else if (kind === 'query') {
      leaveOut(leftOut, 'not visited, the address has a query', withoutValues(path));
    } else if (mayVisit(robots, url.pathname)) {
      paths.add(path);
    } else {
      leaveOut(leftOut, closedReason, path);
    }
  }
  return [...paths];
}
