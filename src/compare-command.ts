import { visible } from './address.ts';
import type { Browsers } from './browsers.ts';
import { drawCard, drawsTheSame } from './card.ts';
import { type Command, type Shared, toSettings, UsageError } from './options.ts';
import { type LeftOut, leaveOut } from './pages.ts';
import { checkPlace, Report } from './report.ts';
import { compareSites, type Result } from './session.ts';
import type { Look, Settings } from './settings.ts';
import type { Visit } from './side.ts';
import { type Snapshot, SnapshotError } from './snapshot.ts';
import { identify, type Live, type Source } from './source.ts';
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

type CompareCommand = Command & { kind: 'compare' };

/** Which pages to start with, and which to add from the links. Pages a snapshot never got to are unknown, not new. */
function choosePages(shared: Shared, before: Snapshot | Live, after: Live, leftOut: LeftOut) {
  const old = 'manifest' in before ? before.manifest : undefined;
  const oldPaths =
    'manifest' in before ? before.manifest.pages.map(({ path }) => path) : before.found.paths;
  const known = new Set(oldPaths);
  const isKnown = (path: string) => {
    const lost = old?.cut === true && !known.has(path);
    if (lost) {
      leaveOut(leftOut, 'not compared, the snapshot stopped at its limit before it', path);
    }
    return !lost;
  };
  const next = ([one, other]: readonly [Visit, Visit]) => {
    const fromOld = 'manifest' in before ? [] : linksOf(one, before, leftOut);
    const fromNew = linksOf(other, after, leftOut).filter(isKnown);
    return wanted({ ...shared, pages: [] }, [...fromOld, ...fromNew], leftOut);
  };
  return {
    most: old ? Math.max(shared.most, oldPaths.length) : shared.most,
    paths: wanted(shared, [...oldPaths, ...after.found.paths.filter(isKnown)], leftOut),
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
  const old =
    before.kind === 'snapshot'
      ? before.snapshot
      : await open(before, settings, shared, tools, world);
  const now = await open(after, settings, shared, tools, world);
  const live = 'manifest' in old ? [now] : [old, now];

  const [summary, report] = [new Summary(), new Report()];
  const plan = {
    ...choosePages(shared, old, now, leftOut),
    before: 'manifest' in old ? old : old.side,
    after: now.side,
    settings,
    jobs: jobsFor(shared, live),
    sameInDark: ({ browser }: Look) =>
      live.length === 2 && live.every(({ side }) => !side.mayHaveDark(browser)),
  };
  const paths = await compareSites(plan, leftOut, async (result, progress) => {
    line.show(progress);
    summary.add(result);
    report.add(result);
    if (json) {
      world.out.write(`${JSON.stringify(toJson(result))}\n`);
    }
  });
  line.end();
  summary.addLeftOut(leftOut);
  summary.demand(shared.pages);
  summary.sort(paths);
  if (json) {
    for (const [reason, missed] of leftOut) {
      for (const path of missed) {
        world.out.write(`${JSON.stringify({ path, state: 'left out', reason })}\n`);
      }
    }
  } else {
    const coloured = useColour(shared.colour, world.out.isTTY ?? false, world.environment);
    world.out.write(describe(summary, settings, coloured));
  }
  world.err.write(describeUnchecked(summary));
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
    const { changes, unsteady, notes } = outcome;
    return { path, ...look, state: 'compared', changes, unsteady, notes };
  }
  const { kind, ...rest } = outcome;
  return { path, ...look, state: kind, ...rest };
}
