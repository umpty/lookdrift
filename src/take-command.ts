import { visible } from './address.ts';
import { count } from './count.ts';
import { type Command, toSettings, UsageError } from './options.ts';
import { overLimit } from './pages.ts';
import { SnapshotWriter } from './snapshot.ts';
import { identify } from './source.ts';
import { Summary } from './summary.ts';
import { takeSite } from './taking.ts';
import { describeUnchecked } from './text.ts';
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

/** Takes the pictures of a site and keeps them. */
export async function takeCommand(
  { source: text, snapshot, replace, shared }: Command & { kind: 'take' },
  world: World,
): Promise<number> {
  const source = await identify(text);
  if (!isLiveSource(source)) {
    throw new UsageError(`${source.name} is a snapshot already`);
  }
  const settings = toSettings(shared.chosen, Date.now());
  const tools = await prepare(shared, world);
  const writer = await SnapshotWriter.start(snapshot, replace, world.veil);
  world.cleanup.add(() => writer.abandon());
  const progress = new ProgressLine(world, shared.quiet);
  progress.start();
  const live = await open(source, settings, shared, tools, world);
  const { pages, cut } = await takeSite(
    {
      side: live.side,
      browsers: tools.browsers,
      settings,
      paths: wanted(shared, live.found.paths, tools),
      most: shared.most,
      jobs: jobsFor(shared, [live]),
      next: (visit) => wanted({ ...shared, pages: [] }, linksOf(visit, live, tools.leftOut), tools),
    },
    writer,
    tools.leftOut,
    (number, known) => progress.show({ done: number, known }),
  );
  progress.end();
  const taken = pages.filter(({ kind }) => kind === 'taken');
  const summary = new Summary();
  for (const page of pages) {
    if (page.kind === 'taken') {
      for (const { look, notes, unsteady, leads, isPartial } of page.pictures) {
        const outcome = {
          kind: 'compared',
          changes: [],
          notes,
          isPartial,
          unsteady: 0,
          restless: unsteady,
          ...(leads !== undefined && { leads }),
        } as const;
        summary.add({ path: page.path, look, outcome });
      }
    } else if (page.kind !== 'missing') {
      const outcome = { kind: 'failed', reason: page.reason } as const;
      summary.add({ path: page.path, outcome });
    }
  }
  summary.addLeftOut(tools.leftOut, shared.isMostChosen ? undefined : overLimit(shared.most));
  summary.demand(shared.pages);
  world.err.write(describeUnchecked(summary, settings));
  if (taken.length === 0) {
    world.err.write('lookdrift: no page could be taken, so there is no snapshot\n');
    return exitCodes.unfinished;
  }
  await writer.finish({
    source: source.name,
    settings,
    cut,
    folder: source.kind === 'folder',
    asked: shared.pages,
    pages,
  });
  if (!shared.quiet) {
    const amount = `${count(taken.length, 'page')}, ${count(summary.pictures, 'picture')}`;
    world.out.write(`${amount} in ${visible(snapshot)}\n`);
  }
  return summary.failures > 0 ? exitCodes.unfinished : exitCodes.done;
}
