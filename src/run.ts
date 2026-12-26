import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { visible } from './address.ts';
import { BrowserError, Browsers } from './browsers.ts';
import { drawCard, drawsTheSame } from './card.ts';
import { count } from './count.ts';
import { type Keyring, readKeyring } from './credentials.ts';
import { help } from './help.ts';
import { type Command, parseCommand, type Shared, toSettings, UsageError } from './options.ts';
import { follow, isLocal, type LeftOut } from './pages.ts';
import { PngError } from './png.ts';
import { Report, ReportError } from './report.ts';
import { fits } from './robots.ts';
import { compareSites, type Progress, type Result } from './session.ts';
import type { Settings } from './settings.ts';
import { setup } from './setup.ts';
import type { Side, Visit } from './side.ts';
import { type Snapshot, SnapshotError, SnapshotWriter } from './snapshot.ts';
import { goLive, identify, type Live, SiteError, type Source } from './source.ts';
import { Summary } from './summary.ts';
import { takeSite } from './taking.ts';
import { describe, describeUnchecked, useColour } from './text.ts';

interface Output {
  write(text: string): unknown;
  readonly isTTY?: boolean;
}

export interface World {
  readonly out: Output;
  readonly err: Output;
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** What has to be stopped or removed when the program ends early. */
  readonly cleanup: Set<() => Promise<void>>;
}

const done = 0;
const differs = 1;
const wrongUsage = 2;
const unfinished = 3;

function version(): string {
  const manifest: unknown = createRequire(import.meta.url)('../package.json');
  const known = typeof manifest === 'object' && manifest !== null && 'version' in manifest;
  return known ? String(manifest.version) : '';
}

/** Runs the program and returns its exit code. */
export async function run(args: string[], world: World): Promise<number> {
  const { out, err, cleanup } = world;
  try {
    return await execute(parseCommand(args), world);
  } catch (error) {
    if (error instanceof UsageError) {
      const [topic] = args;
      const line = topic === 'compare' || topic === 'take' || topic === 'setup' ? topic : undefined;
      const [usage] = help(line).split('\n', 1);
      err.write(`lookdrift: ${visible(error.message)}\n${usage}\n`);
      return wrongUsage;
    }
    if (
      [SiteError, SnapshotError, BrowserError, ReportError].some((kind) => error instanceof kind)
    ) {
      err.write(`lookdrift: ${error instanceof Error ? error.message : ''}\n`);
      return unfinished;
    }
    if (error instanceof PngError) {
      err.write(`lookdrift: a picture cannot be read: ${error.message}\n`);
      return unfinished;
    }
    throw error;
  } finally {
    await Promise.allSettled([...cleanup].map((clean) => clean()));
    cleanup.clear();
    out.write('');
  }
}

async function execute(command: Command, world: World): Promise<number> {
  switch (command.kind) {
    case 'help':
      world.out.write(help(command.about));
      return done;
    case 'version':
      world.out.write(`${version()}\n`);
      return done;
    case 'setup':
      return (await setup(command.browsers, command.system)) ? done : unfinished;
    case 'take':
      return takeCommand(command, world);
    case 'compare':
      return compareCommand(command, world);
  }
}

function isLiveSource(source: Source): source is Source & { kind: 'site' | 'folder' } {
  return source.kind !== 'snapshot';
}

function wanted(shared: Shared, paths: readonly string[], leftOut: LeftOut): string[] {
  return (shared.pages.length > 0 ? shared.pages : paths).filter((path) =>
    isWanted(shared, path, leftOut),
  );
}

function isWanted(shared: Shared, path: string, leftOut: LeftOut): boolean {
  const out = shared.exclude.some((pattern) => fits(pattern, path));
  if (out) {
    leftOut.set('excluded', (leftOut.get('excluded') ?? new Set()).add(path));
  }
  return !out;
}

function linksOf(visit: Visit, live: Live, leftOut: LeftOut): string[] {
  const { found, site } = live;
  return visit.kind === 'taken' && found.follow
    ? follow(visit.links, site, found.robots, leftOut)
    : [];
}

/** Two pages at a time is kind to a site of somebody else. One on this machine can take what the machine can. */
function jobsFor({ jobs }: Shared, sites: readonly Live[]): number {
  const own = sites.every(({ site }) => isLocal(site));
  return jobs ?? (own ? Math.max(2, Math.min(6, availableParallelism() - 1)) : 2);
}

function progressLine({ err }: World, shared: Shared): (progress: Progress) => void {
  if (shared.quiet || !err.isTTY) {
    return () => undefined;
  }
  return ({ done: number, known }) => {
    err.write(
      `\r\u001b[K${number} of ${count(known, 'page')}${number === known ? '\r\u001b[K' : ''}`,
    );
  };
}

interface Tools {
  readonly browsers: Browsers;
  readonly keyring: Keyring;
  readonly leftOut: LeftOut;
}

async function prepare(shared: Shared, world: World): Promise<Tools> {
  const keyring = await readKeyring(shared.credentials, world.environment);
  const browsers = new Browsers();
  world.cleanup.add(() => browsers.close());
  return { browsers, keyring, leftOut: new Map() };
}

async function open(
  source: Source & { kind: 'site' | 'folder' },
  settings: Settings,
  shared: Shared,
  tools: Tools,
  world: World,
): Promise<Live> {
  const live = await goLive(source, { ...tools, settings, shared });
  if (live.server) {
    const { server } = live;
    world.cleanup.add(() => server.close());
  }
  return live;
}

async function takeCommand(
  { source: text, snapshot, replace, shared }: Command & { kind: 'take' },
  world: World,
): Promise<number> {
  const source = await identify(text);
  if (!isLiveSource(source)) {
    throw new UsageError(`${source.name} is a snapshot already`);
  }
  const settings = toSettings(shared.chosen, Date.now());
  const tools = await prepare(shared, world);
  const writer = await SnapshotWriter.start(snapshot, replace);
  world.cleanup.add(() => writer.abandon());
  const live = await open(source, settings, shared, tools, world);
  const show = progressLine(world, shared);
  const { pages, cut } = await takeSite(
    {
      side: live.side,
      browsers: tools.browsers,
      settings,
      paths: wanted(shared, live.found.paths, tools.leftOut),
      most: shared.most,
      jobs: jobsFor(shared, [live]),
      next: (visit) =>
        wanted({ ...shared, pages: [] }, linksOf(visit, live, tools.leftOut), tools.leftOut),
    },
    writer,
    tools.leftOut,
    (number, known) => show({ done: number, known }),
  );
  const taken = pages.filter(({ kind }) => kind === 'taken');
  const summary = new Summary();
  for (const page of pages) {
    if (page.kind === 'taken') {
      for (const { look, notes, unsteady } of page.pictures) {
        const outcome = {
          kind: 'compared',
          changes: [],
          notes,
          unsteady: unsteady.length,
        } as const;
        summary.add({ path: page.path, look, outcome });
      }
    } else {
      const outcome = { kind: 'failed', reason: page.reason } as const;
      summary.add({ path: page.path, outcome });
    }
  }
  summary.addLeftOut(tools.leftOut);
  world.err.write(describeUnchecked(summary));
  if (taken.length === 0) {
    world.err.write('lookdrift: no page could be taken, so there is no snapshot\n');
    return unfinished;
  }
  await writer.finish({ source: source.name, settings, cut, pages });
  if (!shared.quiet) {
    const amount = `${count(taken.length, 'page')}, ${count(summary.pictures, 'picture')}`;
    world.out.write(`${amount} in ${visible(snapshot)}\n`);
  }
  return summary.failures > 0 ? unfinished : done;
}

async function checkMachine(snapshot: Snapshot, browsers: Browsers, name: string): Promise<void> {
  for (const browser of snapshot.manifest.settings.browsers) {
    if (!drawsTheSame(await snapshot.card(browser), await drawCard(browsers, browser))) {
      throw new SnapshotError(
        `${name} was taken where ${browser} draws in another way, so everything would differ. ` +
          'Take both on one machine, with the same version of lookdrift',
      );
    }
  }
}

async function compareCommand(
  { before: first, after: second, report: file, json, shared }: Command & { kind: 'compare' },
  world: World,
): Promise<number> {
  const before = await identify(first);
  const after = await identify(second);
  if (!isLiveSource(after)) {
    throw new UsageError(`${after.name} is a snapshot. It can only be <before>`);
  }
  const old = before.kind === 'snapshot' ? before.snapshot : undefined;
  if (old && Object.keys(shared.chosen).length > 0) {
    throw new UsageError(
      `${before.name} decides the browsers, widths, schemes, locale and hidden elements`,
    );
  }
  const settings = old?.manifest.settings ?? toSettings(shared.chosen, Date.now());
  const tools = await prepare(shared, world);
  const { leftOut } = tools;
  if (old) {
    await checkMachine(old, tools.browsers, before.name);
  }
  const oldLive = isLiveSource(before)
    ? await open(before, settings, shared, tools, world)
    : undefined;
  const newLive = await open(after, settings, shared, tools, world);
  const side: Side | undefined = oldLive?.side ?? old;
  if (!side) {
    throw new UsageError(`${before.name} cannot be compared`);
  }
  const oldPaths = oldLive?.found.paths ?? old?.manifest.pages.map(({ path }) => path) ?? [];
  const known = new Set(oldPaths);
  const unknown = (path: string) => {
    const lost = old?.manifest.cut === true && !known.has(path);
    if (lost) {
      const reason = 'not compared, the snapshot stopped at its limit before it';
      leftOut.set(reason, (leftOut.get(reason) ?? new Set()).add(path));
    }
    return lost;
  };
  const summary = new Summary();
  const report = new Report();
  const show = progressLine(world, shared);
  const paths = await compareSites(
    {
      before: side,
      after: newLive.side,
      settings,
      most: shared.most,
      jobs: jobsFor(shared, oldLive ? [oldLive, newLive] : [newLive]),
      paths: wanted(
        shared,
        [...oldPaths, ...newLive.found.paths.filter((path) => !unknown(path))],
        leftOut,
      ),
      sameInDark: ({ browser }) =>
        [oldLive?.side, newLive.side].every(
          (one) => one !== undefined && !one.mayHaveDark(browser),
        ),
      next: ([one, other]) =>
        wanted(
          { ...shared, pages: [] },
          [
            ...(oldLive ? linksOf(one, oldLive, leftOut) : []),
            ...linksOf(other, newLive, leftOut).filter((path) => !unknown(path)),
          ],
          leftOut,
        ),
    },
    leftOut,
    async (result, progress) => {
      show(progress);
      summary.add(result);
      report.add(result);
      if (json) {
        world.out.write(`${JSON.stringify(toJson(result))}\n`);
      }
    },
  );
  summary.addLeftOut(leftOut);
  summary.demand(shared.pages);
  summary.sort(paths);
  if (json) {
    for (const [reason, missed] of leftOut) {
      for (const path of missed) {
        world.out.write(`${JSON.stringify({ path, state: 'left out', reason })}\n`);
      }
    }
  }
  if (!json) {
    world.out.write(
      describe(
        summary,
        settings,
        useColour(shared.colour, world.out.isTTY ?? false, world.environment),
      ),
    );
  }
  world.err.write(describeUnchecked(summary));
  const name = file ?? 'lookdrift.html';
  const wantsReport = file !== undefined || summary.differences.size > 0;
  if (wantsReport || (await Report.isThere(name))) {
    const site = (source: Source) => (source.kind === 'site' ? source.address : undefined);
    await report.write(name, summary, settings, {
      before: {
        name:
          before.kind === 'snapshot'
            ? `${before.name}, pictures of ${before.snapshot.manifest.source}`
            : before.name,
        site: site(before),
      },
      after: { name: after.name, site: site(after) },
    });
    if (!json && !shared.quiet) {
      world.out.write(`Report in ${visible(name)}\n`);
    }
  }
  if (summary.differences.size > 0) {
    return differs;
  }
  return summary.failures > 0 || summary.pictures === 0 ? unfinished : done;
}

function toJson({ path, look, outcome }: Result): unknown {
  if (outcome.kind === 'compared') {
    const { changes, unsteady, notes } = outcome;
    return { path, ...look, state: 'compared', changes, unsteady, notes };
  }
  const { kind, ...rest } = outcome;
  return { path, ...look, state: kind, ...rest };
}
