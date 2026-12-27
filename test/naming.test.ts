import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Browsers } from '../src/browsers.ts';
import type { Box, Link } from '../src/inpage.ts';
import { findElement } from '../src/naming.ts';
import { toSettings } from '../src/options.ts';
import { follow, isLocal, type LeftOut } from '../src/pages.ts';
import { parseRobots } from '../src/robots.ts';
import { LiveSide } from '../src/side.ts';
import { Veil } from '../src/veil.ts';

const boxes: Box[] = [
  [0, 0, 1000, 60, 'header', 0],
  [0, 0, 1000, 60, 'nav.bar', 0],
  [900, 10, 80, 40, 'a.login', 0],
  [0, 60, 1000, 900, 'main', 0],
];

test('names the smallest element around a change, and where it is', () => {
  const name = (x: number, y: number, width: number, height: number) =>
    findElement(boxes, { x, y, width, height }).name;
  assert.equal(name(910, 20, 30, 12), 'header a.login');
  assert.equal(name(100, 20, 30, 12), 'header nav.bar');
  assert.equal(name(100, 200, 30, 12), 'main');
  assert.equal(name(100, 20, 30, 500), 'page');
});

test('keeps to robots.txt when it follows links', () => {
  const site = new URL('https://example.com/');
  const robots = parseRobots('User-agent: *\nDisallow: /closed', 'lookdrift');
  const leftOut: LeftOut = new Map();
  const links: Link[] = ['open', 'closed/a', 'open'].map((path) => ({
    address: `https://example.com/${path}`,
    acts: false,
  }));
  links.push({ address: 'https://example.com/order', acts: true });
  assert.deepEqual(follow(links, site, robots, leftOut), ['/open']);
  assert.deepEqual(
    [...leftOut.values()].flatMap((paths) => [...paths]),
    ['/closed/a', '/order'],
  );
});

test('keeps the distance between visits that a site asks for', async () => {
  const settings = toSettings({ browsers: ['chromium'] }, 0);
  const kind = { credentials: undefined, isFolder: false, hasOtherNames: false };
  const place = { browsers: new Browsers(), settings, veil: new Veil(), ...kind };
  const site = new URL('http://127.0.0.1:1/');
  const side = new LiveSide({ ...place, site, robots: { rules: [], sitemaps: [], delay: 0.7 } });
  const look = { browser: 'chromium', width: 390, scheme: 'light' } as const;
  const start = performance.now();
  await Promise.all(['/a', '/b', '/c'].map((path) => side.visit(path, look)));
  assert.ok(performance.now() - start > 1300);
  await place.browsers.close();
});

test('knows this machine', () => {
  const local = ['localhost:3000', '127.0.0.1', '127.1.2.3', '[::1]:80', 'shop.localhost'];
  const remote = ['example.com', '10.0.0.1', 'localhost.example.com', '127.0.0.1.example.com'];
  assert.ok(local.every((host) => isLocal(new URL(`http://${host}/`))));
  assert.ok(!remote.some((host) => isLocal(new URL(`http://${host}/`))));
});

test('starts another browser when one hangs', async () => {
  const browsers = new Browsers();
  const hanging = await browsers.get('chromium');
  assert.equal(await browsers.get('chromium'), hanging);
  browsers.replace('chromium', hanging);
  await Promise.resolve();
  const next = await browsers.get('chromium');
  assert.ok(next !== hanging && next.isConnected());
  await browsers.close();
  await assert.rejects(browsers.get('chromium'), /the run was ended/);
});
