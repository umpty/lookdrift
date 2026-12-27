import { visible } from './address.ts';
import type { Browsers } from './browsers.ts';
import { drawCard, drawsTheSame } from './card.ts';
import { type Command, type Shared, toSettings, UsageError } from './options.ts';
import { leaveOut, overLimit } from './pages.ts';
import { checkPlace, Report } from './report.ts';
import { compareSites, type Result } from './session.ts';
import type { Settings } from './settings.ts';
import { otherNames, type Visit } from './side.ts';
import { type Snapshot, SnapshotError } from './snapshot.ts';
import { identify, type Live, SiteError, type Source } from './source.ts';
import { Summary } from './summary.ts';
import { describe, describeUnchecked, useColour } from './text.ts';
import {
  exitCodes,
  isLiveSource,
  jobsFor,
  linksOf,
  open,
  ProgressLine,
  prepare,
  type Tools,
  type World,
  wanted,
} from './work.ts';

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

/** Whether two addresses are one place. This machine has several names for itself. */
function isSamePlace(one: URL, other: URL): boolean {
  const plain = ({ href, hostname }: URL) =>
    /^(127\.0\.0\.1|\[::1\])$/.test(hostname) ? href.replace(hostname, 'localhost') : href;
  return plain(one) === plain(other);
}

type CompareCommand = Command & { kind: 'compare' };

/** Which pages to start with, and which to add from the links. Pages a snapshot never got to are unknown, not new. */
function choosePages(
  shared: Shared,
  before: Snapshot | Live,
  after: Live,
  tools: Tools,
  hasOtherNames: boolean,
) {
  const { leftOut } = tools;
  const old = 'manifest' in before ? before.manifest : undefined;
  const oldPaths =
    'manifest' in before ? before.manifest.pages.map(({ path }) => path) : before.found.paths;
  const known = new Set(oldPaths);
  const isKnown = (path: string) => {
    const isOther = old !== undefined && old.asked.length > 0;
    const lost = (isOther || old?.cut === true) && !known.has(path);
    if (lost) {
      const reason = isOther ? 'was made of other pages' : 'stopped at its limit before it';
      leaveOut(leftOut, `not compared, the snapshot ${reason}`, path);
    }
    return !lost;
  };
  /** Leaves out what the other side has already under another name of the same file. */
  const lists = { before: new Set<string>(), after: new Set<string>() };
  const onlyNew = (paths: readonly string[], side: 'before' | 'after') => {
    const other = lists[side === 'before' ? 'after' : 'before'];
    return paths.filter((path) => {
      const names = hasOtherNames && !other.has(path) ? otherNames(path) : [];
      const isThere = names.some((name) => other.has(name));
      if (!isThere) {
        lists[side].add(path);
      }
      return !isThere;
    });
  };
  const next = ([one, other]: readonly [Visit, Visit]) => {
    const fromOld = 'manifest' in before ? [] : linksOf(one, before, leftOut);
    const paths = [
      ...onlyNew(fromOld, 'before'),
      ...onlyNew(linksOf(other, after, leftOut), 'after').filter(isKnown),
    ];
    return wanted({ ...shared, pages: [] }, paths, tools);
  };
  const isAsked = shared.pages.length > 0;
  const paths = isAsked
    ? []
    : [...onlyNew(oldPaths, 'before'), ...onlyNew(after.found.paths, 'after').filter(isKnown)];
  const pages = shared.pages.filter(isKnown);
  return {
    most: old ? Math.max(shared.most, oldPaths.length) : shared.most,
    paths: wanted({ ...shared, pages }, paths, tools),
    next,
  };
}

/** Compares two sites, or a site with pictures of an earlier moment. */
export async function compareCommand(command: CompareCommand, world: World): Promise<number> {
  const { shared, json } = command;
  const before = await identify(command.before);
  const after = await identify(command.after);
  if (!isLiveSource(after)) {
    throw new UsageError(`${after.name} is a snapshot. It can only be <before>`);
  }
  if (before.kind === 'snapshot' && Object.keys(shared.chosen).length > 0) {
    throw new UsageError(
      `${before.name} decides the browsers, widths, schemes, locale and hidden elements`,
    );
  }
  const settings =
    before.kind === 'snapshot'
      ? before.snapshot.manifest.settings
      : toSettings(shared.chosen, Date.now());
  const file = command.report ?? 'lookdrift.html';
  if (command.writes) {
    await checkPlace(file);
  }
  const tools = await prepare(shared, world);
  const line = new ProgressLine(world, shared.quiet);
  line.start();
  const { leftOut } = tools;
  if (before.kind === 'snapshot') {
    await checkMachine(before.snapshot, tools.browsers, before.name);
  }
  const hasOtherNames =
    after.kind === 'folder' ||
    before.kind === 'folder' ||
    (before.kind === 'snapshot' && before.snapshot.manifest.folder);
  const old =
    before.kind === 'snapshot'
      ? before.snapshot
      : await open(before, settings, shared, tools, world, hasOtherNames);
  const now = await open(after, settings, shared, tools, world, hasOtherNames);
  const live = 'manifest' in old ? [now] : [old, now];
  if (!('manifest' in old) && isSamePlace(old.site, now.site)) {
    throw new SiteError(`both sides are ${now.site.href}, so nothing could differ`);
  }

  const [summary, report] = [new Summary(), new Report(world.veil)];
  const plan = {
    ...choosePages(shared, old, now, tools, hasOtherNames),
    before: 'manifest' in old ? old : old.side,
    after: now.side,
    settings,
    jobs: jobsFor(shared, live),
  };
  const paths = await compareSites(plan, leftOut, async (result, progress) => {
    line.show(progress);
    summary.add(result);
    report.add(result);
    if (json) {
      world.out.json(toJson(result));
    }
  });
  line.end();
  summary.addLeftOut(leftOut, shared.isMostChosen ? undefined : overLimit(plan.most));
  const asked = 'manifest' in old ? old.manifest.asked : [];
  summary.demand([...new Set([...shared.pages, ...(shared.pages.length > 0 ? [] : asked)])]);
  summary.sort(paths);
  if (json) {
    for (const [reason, missed] of leftOut) {
      for (const path of missed) {
        world.out.json({ path, state: 'left out', reason });
      }
    }
  } else {
    const coloured = useColour(shared.colour, world.out.isTTY, world.environment);
    world.out.write(describe(summary, settings, coloured));
  }
  world.err.write(describeUnchecked(summary, settings));
  await writeReport(command, world, { summary, report, settings, before, after });
  if (summary.differences.size > 0) {
    return exitCodes.differs;
  }
  return summary.failures > 0 || summary.pictures === 0 ? exitCodes.unfinished : exitCodes.done;
}

/** Writes the report when it was asked for, when there is something to show, or when an old one would be wrong now. */
async function writeReport(
  { report: file, writes, json, shared }: CompareCommand,
  world: World,
  result: {
    readonly summary: Summary;
    readonly report: Report;
    readonly settings: Settings;
    readonly before: Source;
    readonly after: Source;
  },
): Promise<void> {
  const { summary, report, settings, before, after } = result;
  const name = file ?? 'lookdrift.html';
  const isWanted = file !== undefined || summary.differences.size > 0;
  if (!writes || (!isWanted && !(await Report.isThere(name)))) {
    return;
  }
  const site = (source: Source) => (source.kind === 'site' ? source.address : undefined);
  const origin =
    before.kind === 'snapshot' ? `, pictures of ${before.snapshot.manifest.source}` : '';
  await report.write(name, summary, settings, {
    before: { name: `${before.name}${origin}`, site: site(before) },
    after: { name: after.name, site: site(after) },
  });
  if (!json && !shared.quiet) {
    world.out.write(`Report in ${visible(name)}\n`);
  }
}

function toJson({ path, look, outcome }: Result): unknown {
  if (outcome.kind === 'compared') {
    const { kind: state, pictures: _, ...rest } = outcome;
    return { path, ...look, state, ...rest };
  }
  const { kind, ...rest } = outcome;
  return { path, ...look, state: kind, ...rest };
}
