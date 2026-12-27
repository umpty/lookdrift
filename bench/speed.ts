import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Browsers } from '../src/browsers.ts';
import { compare } from '../src/compare.ts';
import { toSettings } from '../src/options.ts';
import { everything } from '../src/robots.ts';
import { serve } from '../src/serve.ts';
import { browserNames } from '../src/settings.ts';
import { LiveSide } from '../src/side.ts';
import { Veil } from '../src/veil.ts';
import { Canvas } from '../test/drawing.ts';

async function median(times: number, work: () => unknown): Promise<string> {
  const taken: number[] = [];
  for (let at = 0; at < times; at++) {
    const start = performance.now();
    await work();
    taken.push(performance.now() - start);
  }
  taken.sort((one, other) => one - other);
  const [middle = 0, last = 0] = [taken[times >> 1], taken.at(-1)];
  return `${Math.round(middle)} ms, at most ${Math.round(last)} ms`;
}

function lines(height: number, seed: number, from = Number.POSITIVE_INFINITY): Canvas {
  const canvas = new Canvas(1440, height);
  for (let line = 0, y = 40; y < height - 100; line++, y += 33) {
    y += line === from ? 57 : 0;
    canvas.text(100, y, 1200, seed + line);
  }
  return canvas;
}

const print = (what: string, value: string) => process.stdout.write(`${what}: ${value}\n`);

const start = () => execFileSync(process.execPath, ['dist/cli.js', '--version']);
print('start', await median(20, start));

const page = lines(10_000, 0);
const moved = lines(10_000, 0, 30);
const other = lines(10_000, 5000);
print('compare 1440x10000, moved', await median(5, () => compare(page, moved)));
print('compare 1440x10000, all other', await median(5, () => compare(page, other)));

const directory = await mkdtemp(join(tmpdir(), 'lookdrift-speed-'));
const text = '<p>A page with a few lines of text and nothing to wait for</p>'.repeat(100);
await writeFile(join(directory, 'index.html'), `<!doctype html><title>Speed</title>${text}`);
const [server, browsers] = [await serve(directory, '/'), new Browsers()];
for (const browser of browserNames) {
  const place = { browsers, settings: toSettings({}, Date.now()), site: server.address };
  const side = new LiveSide({
    ...place,
    robots: everything,
    credentials: undefined,
    veil: new Veil(),
    isFolder: true,
    hasOtherNames: false,
  });
  const look = { browser, width: 1440, scheme: 'light' } as const;
  await side.visit('/', look);
  print(`one picture in ${browser}`, await median(9, () => side.visit('/', look)));
}
await browsers.close();
await server.close();
await rm(directory, { recursive: true });
