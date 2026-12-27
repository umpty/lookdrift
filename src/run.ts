import { createRequire } from 'node:module';
import { visible } from './address.ts';
import { NobodyThere } from './ask.ts';
import { BrowserError } from './browsers.ts';
import { compareCommand } from './compare-command.ts';
import { help } from './help.ts';
import { type Command, parseCommand, UsageError } from './options.ts';
import { PngError } from './png.ts';
import { ReportError } from './report.ts';
import { setup } from './setup.ts';
import { SnapshotError } from './snapshot.ts';
import { SiteError } from './source.ts';
import { takeCommand } from './take-command.ts';
import { type Stream, Veil } from './veil.ts';
import { exitCodes, ProgressLine, type World } from './work.ts';

function version(): string {
  const manifest: unknown = createRequire(import.meta.url)('../package.json');
  const known = typeof manifest === 'object' && manifest !== null && 'version' in manifest;
  return known ? String(manifest.version) : '';
}

/** What the program is started with. */
export interface Given {
  readonly out: Stream;
  readonly err: Stream;
  readonly environment: World['environment'];
  readonly cleanup: World['cleanup'];
}

/** Runs the program and returns its exit code. */
export async function run(args: string[], given: Given): Promise<number> {
  const { environment, cleanup } = given;
  const veil = new Veil();
  const [out, err] = [veil.over(given.out), veil.over(given.err)];
  const world: World = { out, err, veil, environment, cleanup };
  try {
    return await execute(parseCommand(args), world);
  } catch (error) {
    new ProgressLine(world).end();
    if (error instanceof UsageError) {
      const [topic] = args;
      const line = topic === 'compare' || topic === 'take' || topic === 'setup' ? topic : undefined;
      const [usage] = help(line).split('\n', 1);
      err.write(`lookdrift: ${visible(error.message)}\n${usage}\n`);
      return exitCodes.wrongUsage;
    }
    if (
      [NobodyThere, SiteError, SnapshotError, BrowserError, ReportError].some(
        (kind) => error instanceof kind,
      )
    ) {
      err.write(`lookdrift: ${error instanceof Error ? error.message : ''}\n`);
      return exitCodes.unfinished;
    }
    if (error instanceof PngError) {
      err.write(`lookdrift: a picture cannot be read: ${error.message}\n`);
      return exitCodes.unfinished;
    }
    // Exit code 1 would say that there are differences.
    err.write(`lookdrift: unexpected: ${error instanceof Error ? error.stack : String(error)}\n`);
    return exitCodes.unfinished;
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
      return exitCodes.done;
    case 'version':
      world.out.write(`${version()}\n`);
      return exitCodes.done;
    case 'setup':
      return setupCommand(command, world);
    case 'take':
      return takeCommand(command, world);
    case 'compare':
      return compareCommand(command, world);
  }
}

async function setupCommand(
  { browsers, system }: Command & { kind: 'setup' },
  { err }: World,
): Promise<number> {
  if (await setup(browsers, system, (line) => err.write(`${line}\n`))) {
    return exitCodes.done;
  }
  const advice = system || process.platform !== 'linux' ? '' : '. Try: lookdrift setup --with-deps';
  err.write(`lookdrift: the browsers are not ready${advice}\n`);
  return exitCodes.unfinished;
}
