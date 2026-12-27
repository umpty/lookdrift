import { stat } from 'node:fs/promises';
import { visible } from './address.ts';
import type { Browsers } from './browsers.ts';
import type { Keyring } from './credentials.ts';
import { type Shared, UsageError } from './options.ts';
import { type Found, findPages, type LeftOut, settle } from './pages.ts';
import { everything } from './robots.ts';
import { listPages, type Server, serve } from './serve.ts';
import type { Settings } from './settings.ts';
import { LiveSide } from './side.ts';
import { isSnapshot, Snapshot } from './snapshot.ts';
import type { Veil } from './veil.ts';

/** The site cannot be used. */
export class SiteError extends Error {}

export type Source =
  | { readonly kind: 'site'; readonly name: string; readonly address: URL }
  | { readonly kind: 'folder'; readonly name: string }
  | { readonly kind: 'snapshot'; readonly name: string; readonly snapshot: Snapshot };

function readAddress(text: string): URL {
  const url = URL.parse(text);
  if (!url || url.hostname === '') {
    throw new UsageError('An address has to look like https://example.com');
  }
  if (url.username !== '' || url.password !== '') {
    throw new UsageError('An address holds no user or password. Use --credentials');
  }
  if (url.search !== '' || url.hash !== '') {
    throw new UsageError(
      `Give the address of the site, ${url.origin}${url.pathname}, and choose pages with --page`,
    );
  }
  if (/\/[^/]+\.\w+$/.test(url.pathname)) {
    throw new UsageError(
      `Give the address of the site, ${new URL('.', url).href}, and choose pages with --page`,
    );
  }
  url.pathname = url.pathname.replace(/\/*$/, '/');
  return url;
}

/** Finds out what the user means: an address, a folder with a site, or a snapshot. */
export async function identify(text: string): Promise<Source> {
  if (/^https?:/i.test(text)) {
    const address = readAddress(text);
    return { kind: 'site', name: address.href, address };
  }
  const name = visible(text);
  const found = await stat(text).catch(() => undefined);
  if (!found) {
    const port = /^[\w.-]+:\d+(\/|$)/.test(text) ? `. For a site write http://${name}` : '';
    throw new UsageError(`${name} does not exist${port}`);
  }
  if (!found.isDirectory()) {
    throw new UsageError(`${name} is a file. Give the folder that holds the site`);
  }
  if (await isSnapshot(text)) {
    return { kind: 'snapshot', name, snapshot: await Snapshot.open(text) };
  }
  return { kind: 'folder', name: text };
}

export interface Live {
  readonly side: LiveSide;
  readonly site: URL;
  readonly found: Found;
  readonly server: Server | undefined;
}

/** Starts what is needed to look at a site, and finds its pages. */
export async function goLive(
  source: Source & { kind: 'site' | 'folder' },
  context: {
    readonly browsers: Browsers;
    readonly settings: Settings;
    readonly shared: Shared;
    readonly keyring: Keyring;
    readonly leftOut: LeftOut;
    readonly veil: Veil;
    readonly hasOtherNames: boolean;
  },
): Promise<Live> {
  const { browsers, settings, shared, keyring, leftOut, veil, hasOtherNames } = context;
  if (source.kind === 'folder') {
    const paths = await listPages(source.name);
    if (paths.length === 0) {
      throw new UsageError(`${visible(source.name)} holds no HTML files`);
    }
    const server = await serve(source.name, shared.base);
    const place = { browsers, settings, veil, site: server.address, robots: everything };
    const side = new LiveSide({
      ...place,
      credentials: undefined,
      isFolder: true,
      hasOtherNames: true,
    });
    const found = { paths, follow: false, robots: everything };
    return { side, site: server.address, found, server };
  }
  const { address } = source;
  const site = await settle(address, keyring.get(address.origin));
  if (!site) {
    throw new SiteError(`${address.href} leads to another site. Give the address of that one`);
  }
  const credentials = keyring.get(site.origin);
  const options = {
    ignoreRobots: shared.ignoreRobots,
    most: shared.most,
    ...(credentials && { credentials }),
  };
  const found =
    shared.pages.length > 0
      ? { paths: [], follow: false, robots: everything }
      : await findPages(site, options, leftOut);
  const side = new LiveSide({
    browsers,
    settings,
    site,
    robots: found.robots,
    credentials,
    veil,
    isFolder: false,
    hasOtherNames,
  });
  return { side, site, found, server: undefined };
}
