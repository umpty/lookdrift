/// <reference lib="dom" />
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import axe from 'axe-core';
import { Browsers } from '../src/browsers.ts';
import type { Change } from '../src/compare.ts';
import { toSettings } from '../src/options.ts';
import { decodePng } from '../src/png.ts';
import { Report, ReportError } from '../src/report.ts';
import type { Result } from '../src/session.ts';
import { Summary } from '../src/summary.ts';
import { Veil } from '../src/veil.ts';
import { Canvas } from './drawing.ts';
import { temporary } from './site.ts';

const settings = toSettings({ browsers: ['chromium'], widths: [800], schemes: ['light'] }, 0);
const look = { browser: 'chromium', width: 800, scheme: 'light' } as const;
const rect = { x: 700, y: 900, width: 20, height: 10 };
const sides = {
  before: { name: 'https://old.test/', site: new URL('https://old.test/') },
  after: { name: 'folder', site: undefined },
};

function result(path: string, element: string, colour = 0xff0000ff): Result {
  const before = new Canvas(800, 2000);
  const after = new Canvas(800, 2000).fill(rect, colour);
  const change: Change = { kind: 'changed', before: rect, after: rect };
  const pictures = { before, after };
  const changes = [{ ...change, element }];
  return {
    path,
    look,
    outcome: {
      kind: 'compared',
      changes,
      unsteady: 0,
      restless: [],
      notes: [],
      isPartial: false,
      pictures,
    },
  };
}

async function write(file: string, results: readonly Result[]): Promise<string> {
  const [summary, report] = [new Summary(), new Report(new Veil())];
  for (const one of results) {
    summary.add(one);
    report.add(one);
  }
  await report.write(file, summary, settings, sides);
  return readFile(file, 'utf8');
}

test('shows the same change on many pages once', async (t) => {
  const file = join(await temporary(t), 'report.html');
  const page = await write(file, [result('/a', 'main p'), result('/b', 'main p')]);
  assert.equal(page.match(/<img /g)?.length, 2);
  assert.match(page, /<h1>1 difference<\/h1>/);
  assert.match(page, /href="https:\/\/old\.test\/b" aria-label="before \/b"/);
  assert.doesNotMatch(page, /aria-label="after/);
  const [, picture = ''] = [...page.matchAll(/base64,([^"]+)/g)].map(([, data]) => data);
  const { width, height, pixels } = decodePng(Buffer.from(picture, 'base64'));
  assert.deepEqual([width, height], [560, 170]);
  assert.equal(pixels.filter((value) => value === 0xff0000ff).length, 200);
});

test('shows different changes of one element apart', async (t) => {
  const file = join(await temporary(t), 'report.html');
  const page = await write(file, [
    result('/a', 'main p'),
    result('/b', 'main p', 0xff00ff00),
    result('/b', 'main h1'),
  ]);
  assert.equal(page.match(/<img /g)?.length, 6);
  assert.match(page, /<h1>2 differences<\/h1>/);
});

test('needs nothing but itself, and runs nothing', async (t) => {
  const file = join(await temporary(t), 'report.html');
  const page = await write(file, [result('/a', 'main p')]);
  assert.match(page, /default-src 'none'; img-src data:; style-src 'sha256-/);
  assert.doesNotMatch(page, /<script|<link|@import|url\(|style="/);
});

test('shows names from a site as text', async (t) => {
  const file = join(await temporary(t), 'report.html');
  const name = '"><script>alert(1)</script>\u202e\u001b[2J';
  const page = await write(file, [result(`/${name}`, `p.${name}`)]);
  assert.ok(!page.includes('<script'));
  assert.ok(!page.includes('\u202e') && !page.includes('\u001b'));
  assert.match(page, /&quot;&gt;&lt;script&gt;alert\(1\)/);
});

test('keeps a file that is not its own', async (t) => {
  const directory = await temporary(t);
  const file = join(directory, 'index.html');
  await writeFile(file, '<h1>Mine</h1>');
  await assert.rejects(write(file, []), ReportError);
  assert.equal(await readFile(file, 'utf8'), '<h1>Mine</h1>');
  await assert.rejects(write(join(directory, 'none', 'report.html'), []), ReportError);
  await assert.rejects(write(directory, []), ReportError);
  assert.deepEqual(await readdir(directory), ['index.html']);
  const own = join(directory, 'report.html');
  await write(own, []);
  assert.match(await write(own, [result('/a', 'p')]), /1 difference/);
});

test('can be used by everybody, on a phone and a desk, in the light and in the dark', async (t) => {
  const file = join(await temporary(t), 'report.html');
  const broken = { path: '/x', outcome: { kind: 'failed', reason: 'no answer' } } as const;
  const long = `main div.${'a-long-name-'.repeat(12)}`;
  await write(file, [result('/a', 'main p'), result('/b', long, 0xff00ff00), broken]);
  const browsers = new Browsers();
  t.after(() => browsers.close());
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const width of [320, 1440]) {
      const browser = await browsers.get('chromium');
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme });
      const complaints: string[] = [];
      page.on('console', (message) => complaints.push(message.text()));
      await page.goto(pathToFileURL(file).href);
      await page.evaluate(axe.source);
      const found: unknown = await page.evaluate(
        "axe.run().then(({ violations }) => violations.map(({ id, nodes }) => id + ' ' + nodes[0].html))",
      );
      assert.deepEqual(found, [], `${colorScheme} ${width}`);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.equal(wide, width);
      assert.deepEqual(complaints, []);
      const shown = () => page.locator('.pair').first().locator('figure:visible').count();
      assert.equal(await shown(), 2);
      await page.getByLabel('After', { exact: true }).check();
      assert.equal(await shown(), 1);
      await page.close();
    }
  }
});
