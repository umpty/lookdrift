import { availableParallelism } from 'node:os';
import { visible } from './address.ts';
import { Browsers } from './browsers.ts';
import { count } from './count.ts';
import { type Keyring, readKeyring } from './credentials.ts';
import type { Shared } from './options.ts';
import { follow, isLocal, type LeftOut, leaveOut } from './pages.ts';
import { fits } from './robots.ts';
import type { Progress } from './session.ts';
import type { Settings } from './settings.ts';
import type { Visit } from './side.ts';
import { goLive, type Live, type Source } from './source.ts';
import type { Output, Veil } from './veil.ts';

export interface World {
  readonly out: Output;
  readonly err: Output;
  /** Knows the secrets that may not be written. */
  readonly veil: Veil;
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** What has to be stopped or removed when the program ends early. */
  readonly cleanup: Set<() => Promise<void>>;
}

export const exitCodes = { done: 0, differs: 1, wrongUsage: 2, unfinished: 3 } as const;

export function isLiveSource(source: Source): source is Source & { kind: 'site' | 'folder' } {
  return source.kind !== 'snapshot';
}

export function wanted(
  shared: Shared,
  paths: readonly string[],
  { leftOut, veil }: Pick<Tools, 'leftOut' | 'veil'>,
): string[] {
  return (shared.pages.length > 0 ? shared.pages : paths).filter((path) =>
    isWanted(shared, path, leftOut, veil),
  );
}

function isWanted(shared: Shared, path: string, leftOut: LeftOut, veil: Veil): boolean {
  const out = shared.exclude.some((pattern) => fits(pattern, path));
  if (out) {
    leaveOut(leftOut, 'excluded', path);
  }
  // Its name could not be written anywhere, so nobody could tell what became of it.
  const isSecret = !out && veil.hides(path);
  if (isSecret) {
    leaveOut(leftOut, 'not visited, the address holds a secret', veil.text(path));
  }
  return !out && !isSecret;
}

export function linksOf(visit: Visit, live: Live, leftOut: LeftOut): string[] {
  const { found, site } = live;
  return visit.kind === 'taken' && found.follow
    ? follow(visit.links, site, found.robots, leftOut)
    : [];
}

/** Two pages at a time is kind to a site of somebody else. One on this machine can take what the machine can. */
export function jobsFor({ jobs }: Shared, sites: readonly Live[]): number {
  const own = sites.every(({ site }) => isLocal(site));
  return jobs ?? (own ? Math.max(2, Math.min(6, availableParallelism() - 1)) : 2);
}

/** One line on the terminal of a person that says how far the work is. */
export class ProgressLine {
  readonly #err: World['err'] | undefined;

  constructor({ err }: World, quiet = false) {
    this.#err = quiet || !err.isTTY ? undefined : err;
  }

  start(): void {
    this.#write('looking for pages');
  }

  #write(text: string): void {
    this.#err?.write(`\r\u001b[K${text}`);
  }

  show({ done, known }: Progress): void {
    this.#write(`${done} of ${count(known, 'page')}`);
  }

  end(): void {
    this.#write('');
  }
}

export interface Tools {
  readonly veil: Veil;
  readonly browsers: Browsers;
  readonly keyring: Keyring;
  readonly leftOut: LeftOut;
}

export async function prepare(shared: Shared, world: World): Promise<Tools> {
  const keyring = await readKeyring(shared.credentials, world.environment);
  const { veil } = world;
  for (const credentials of keyring.values()) {
    veil.learn(credentials);
  }
  for (const name of veil.short) {
    world.err.write(`note: ${visible(name)} is too short to be taken out of what is written\n`);
  }
  const browsers = new Browsers();
  world.cleanup.add(() => browsers.close());
  return { veil, browsers, keyring, leftOut: new Map() };
}

export async function open(
  source: Source & { kind: 'site' | 'folder' },
  settings: Settings,
  shared: Shared,
  tools: Tools,
  world: World,
  hasOtherNames = false,
): Promise<Live> {
  const live = await goLive(source, { ...tools, settings, shared, hasOtherNames });
  if (source.kind === 'site' && live.site.href !== source.address.href) {
    world.err.write(`note: ${source.name} leads to ${live.site.href}\n`);
  }
  if (live.server) {
    const { server } = live;
    world.cleanup.add(() => server.close());
  }
  return live;
}
