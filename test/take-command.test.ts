import assert from 'node:assert/strict';
import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { encodePng } from '../src/png.ts';
import { Canvas } from './drawing.ts';
import { folder, lookdrift, page, paragraphs, quick, site, temporary } from './site.ts';

const clock = '<p id="clock"></p><script>clock.textContent = new Date().toISOString()</script>';

test('compares a site with pictures of an earlier moment', async (t) => {
  const directory = await folder(t, { 'index.html': page(clock), 'a.html': page('Same') });
  const snapshot = join(await temporary(t), 'before');
  const taken = await lookdrift(['take', ...quick, directory, snapshot]);
  assert.deepEqual([taken.status, taken.err], [0, '']);
  assert.match(taken.out, /^2 pages, 2 pictures in /);
  const same = await lookdrift(['compare', snapshot, directory]);
  assert.equal(same.status, 0, same.out + same.err);
  await writeFile(join(directory, 'a.html'), page('Other'));
  await writeFile(join(directory, 'b.html'), page('New'));
  const changed = await lookdrift(['compare', snapshot, directory]);
  assert.equal(changed.status, 1);
  assert.match(changed.out, /new page\n {2}\/b\.html\n/);
  assert.match(changed.out, /2 differences on 2 of 3 pages/);
});

test('knows nothing of the pages that a snapshot was not asked for', async (t) => {
  const pages = { 'index.html': page('Start'), 'a.html': page('Same'), 'b.html': page('Other') };
  const directory = await folder(t, pages);
  const snapshot = join(await temporary(t), 'before');
  const taken = await lookdrift(['take', ...quick, '--page', '/a.html', directory, snapshot]);
  assert.equal(taken.status, 0, taken.err);
  const rest = await lookdrift(['compare', snapshot, directory]);
  assert.equal(rest.status, 0, rest.out + rest.err);
  assert.match(rest.out, /1 page, 1 picture/);
  assert.match(rest.err, /not compared, the snapshot was made of other pages: \/ {2}\/b\.html\n/);
  const other = await lookdrift(['compare', '--page', '/b.html', snapshot, directory]);
  assert.equal(other.status, 3, other.out + other.err);
  assert.match(other.err, /not compared, the snapshot was made of other pages: \/b\.html\n/);
});

test('remembers what changed by itself while taking', async (t) => {
  let visits = 0;
  const address = await site(t, (_, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(page(`${paragraphs(3)}<p>${(++visits * 7919).toString(36)}</p>${paragraphs(3)}`));
  });
  const snapshot = join(await temporary(t), 'before');
  const taken = await lookdrift(['take', ...quick, address, snapshot]);
  assert.match(taken.err, /^note: p changes by itself/);
  const { status, err } = await lookdrift(['compare', snapshot, address]);
  assert.equal(status, 0);
  assert.match(err, /p changes by itself/);
});

test('looks at the dark, also of a site that seems to have none', async (t) => {
  const plain = await folder(t, { 'index.html': page('Text') });
  const dark = await folder(t, {
    'index.html': page('Text<link rel="stylesheet" href="/dark.css">'),
    'dark.css': '@media (prefers-color-scheme: dark) { body { background: #123456 } }',
  });
  const looks = ['--browsers', 'chromium', '--widths', '800'];
  const same = await lookdrift(['compare', ...looks, plain, plain]);
  assert.match(same.out, /1 page, 2 pictures/);
  const snapshot = join(await temporary(t), 'before');
  assert.match(
    (await lookdrift(['take', ...looks, plain, snapshot])).out,
    /^1 page, 2 pictures in/,
  );
  for (const args of [
    [...looks, plain, dark],
    [snapshot, dark],
  ]) {
    const { status, out } = await lookdrift(['compare', ...args]);
    assert.equal(status, 1, out);
    assert.match(out, /1 difference on 1 of 1 page, 2 pictures/);
    assert.match(out, /chromium \/ 800 \/ dark/);
  }
});

test('does not leave out the dark when it could not read every file', async (t) => {
  const start = (colour: string) =>
    site(t, ({ url }, response) => {
      if (url === '/moved.css') {
        response.writeHead(302, { location: '/dark.css' }).end();
      } else if (url === '/dark.css') {
        response.setHeader('content-type', 'text/css');
        response.end(`@media (prefers-color-scheme: dark) { body { background: ${colour} } }`);
      } else {
        response.setHeader('content-type', 'text/html');
        response.end(page('Text<link rel="stylesheet" href="/moved.css">'));
      }
    });
  const args = ['--browsers', 'chromium', '--widths', '800', '--page', '/'];
  const sides = [await start('#123'), await start('#321')];
  assert.equal((await lookdrift(['compare', ...args, ...sides])).status, 1);
});

test('says which pages it could not take', async (t) => {
  const address = await site(t, ({ url = '' }, response) => {
    response.setHeader('content-type', 'text/html');
    response.statusCode = url === '/broken' ? 500 : 200;
    response.end(page('<a href="/broken">broken</a>'));
  });
  const snapshot = join(await temporary(t), 'before');
  const { status, out, err } = await lookdrift(['take', ...quick, address, snapshot]);
  assert.equal(status, 3);
  assert.match(out, /^1 page, 1 picture in /);
  assert.match(err, /not compared, the site answers with status 500: \/broken/);
  const compared = await lookdrift(['compare', snapshot, address]);
  assert.equal(compared.status, 3);
});

test('keeps what is there, and leaves nothing half done', async (t) => {
  const directory = await folder(t, { 'index.html': page('One') });
  const place = await temporary(t);
  const snapshot = join(place, 'before');
  assert.equal((await lookdrift(['take', ...quick, directory, snapshot])).status, 0);
  const again = await lookdrift(['take', ...quick, directory, snapshot]);
  assert.equal(again.status, 3);
  assert.match(again.err, /is there already\. Give another name, or --replace/);
  const replaced = await lookdrift(['take', ...quick, '--replace', directory, snapshot]);
  assert.equal(replaced.status, 0);
  const other = await lookdrift(['take', ...quick, '--replace', directory, directory]);
  assert.equal(other.status, 3);
  assert.match(other.err, /is there and is not a snapshot/);
  const gone = await site(t, (_, response) => response.destroy());
  const nothing = await lookdrift(['take', ...quick, gone, join(place, 'nothing')]);
  assert.equal(nothing.status, 3);
  assert.match(nothing.err, /no page could be taken, so there is no snapshot/);
  assert.deepEqual(await readdir(place), ['before']);
});

test('refuses to compare pictures from a machine that draws in another way', async (t) => {
  const directory = await folder(t, { 'index.html': page('One') });
  const snapshot = join(await temporary(t), 'before');
  await lookdrift(['take', ...quick, directory, snapshot]);
  await writeFile(join(snapshot, 'card-chromium.png'), encodePng(new Canvas(640, 400)));
  const { status, err } = await lookdrift(['compare', snapshot, directory]);
  assert.equal(status, 3);
  assert.match(err, /was taken where chromium draws in another way/);
});

test('refuses a snapshot that is damaged, and one where it does not belong', async (t) => {
  const directory = await folder(t, { 'index.html': page('One') });
  const place = await temporary(t);
  const snapshot = join(place, 'before');
  await lookdrift(['take', ...quick, directory, snapshot]);
  const manifest = await readFile(join(snapshot, 'lookdrift.json'), 'utf8');
  const picture = '0001-chromium-800-light';
  const damage: [string, string | undefined, RegExp][] = [
    ['lookdrift.json', '{', /is damaged/],
    ['lookdrift.json', '[]', /is damaged/],
    ['lookdrift.json', '{}', /is not a snapshot of lookdrift/],
    ['lookdrift.json', manifest.replace('"version": 1', '"version": 2'), /newer version/],
    ['lookdrift.json', manifest.replace('"chromium"', '"../../x"'), /is damaged/],
    ['lookdrift.json', manifest.replace('"cut": false', '"cut": 0'), /is damaged/],
    ['card-chromium.png', undefined, /misses card-chromium\.png/],
    [`${picture}.png`, 'text', /a picture cannot be read: not a PNG file/],
    [`${picture}.json.gz`, 'text', /light\.json\.gz is damaged/],
  ];
  for (const [name, content, message] of damage) {
    const copy = join(place, 'copy');
    await cp(snapshot, copy, { recursive: true });
    if (content === undefined) {
      await rm(join(copy, name));
    } else {
      await writeFile(join(copy, name), content);
    }
    const { status, err } = await lookdrift(['compare', copy, directory]);
    assert.equal(status, 3, name);
    assert.match(err, message);
    await rm(copy, { recursive: true });
  }
  const wrong: [string[], RegExp][] = [
    [['compare', '--widths', '500', snapshot, directory], /decides the browsers, widths/],
    [['compare', directory, snapshot], /is a snapshot\. It can only be <before>/],
    [['take', snapshot, join(place, 'x')], /is a snapshot already/],
  ];
  for (const [args, message] of wrong) {
    const { status, err } = await lookdrift(args);
    assert.equal(status, 2);
    assert.match(err, message);
  }
});
