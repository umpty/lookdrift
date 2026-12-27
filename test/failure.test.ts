import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serve } from '../src/serve.ts';
import { alias, folder, lookdrift, page, quick, site } from './site.ts';

test('names every way in which a page cannot be compared', async (t) => {
  const stranger = await site(t, (_, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(page('Elsewhere'));
  });
  const elsewhere = stranger.replace('127.0.0.1', 'localhost');
  const listener = (away: string) => {
    return site(t, ({ url = '' }, response) => {
      response.setHeader('content-type', 'text/html');
      if (url === '/away') {
        response.writeHead(302, { location: away }).end();
      } else if (url === '/file') {
        response.setHeader('content-disposition', 'attachment; filename="a.bin"');
        response.end('text');
      } else if (url === '/plain') {
        response.writeHead(200, { 'content-type': 'text/plain' }).end('text');
      } else if (url === '/cut') {
        response.destroy();
      } else if (url === '/moved') {
        response.writeHead(302, { location: '/' }).end();
      } else {
        response.end(page('Text'));
      }
    });
  };
  const paths = ['/', '/away', '/file', '/plain', '/cut', '/moved'];
  const pages = paths.flatMap((path) => ['--page', path]);
  const before = await listener(elsewhere);
  const after = await listener(elsewhere);
  const { status, out, err } = await lookdrift(['compare', ...quick, ...pages, before, after]);
  assert.equal(status, 3, out + err);
  assert.match(out, /No differences in what was compared: 2 pages, 2 pictures/);
  assert.match(err, /not there on either side, or leads away: \/away {2}\/file {2}\/plain\n/);
  assert.match(err, /not compared, the browser could not open it.*: \/cut\n/);
  assert.match(err, /leads to \/: \/moved\n/);
  const differing = await lookdrift([
    ...['compare', ...quick, '--page', '/away', before, await listener('/')],
  ]);
  assert.equal(differing.status, 1);
  assert.match(differing.out, /before leads to http:\/\/localhost:\d+, after leads to \/\n/);
});

test('says that a site is not there', async () => {
  const { address, close } = await serve('test', '/');
  await close();
  const nowhere = address.href;
  const refused = await lookdrift(['compare', ...quick, nowhere, alias(nowhere)]);
  assert.deepEqual([refused.status, refused.out], [3, '']);
  assert.match(refused.err, /^lookdrift: http:\/\/127\.0\.0\.1:\d+ refuses the connection/);
  const unknown = await lookdrift(['compare', ...quick, 'http://nowhere.invalid', nowhere]);
  assert.equal(unknown.status, 3);
});

test('goes along with a page that sends its visitor on, but not for ever', async (t) => {
  const address = await site(t, ({ url = '' }, response) => {
    response.setHeader('content-type', 'text/html');
    const go = (where: string) => `<script>setTimeout(() => { location = ${where} }, 20)</script>`;
    const scripts: Record<string, string> = { '/': go("'/end'"), '/end': '' };
    response.end(page(`Text ${scripts[url] ?? go("'/on?' + Math.random() + Date.now()")}`));
  });
  const good = await lookdrift(['compare', ...quick, address, alias(address)]);
  assert.deepEqual([good.status, good.err], [0, 'note: leads to /end: /\n']);
  const bad = await lookdrift(['compare', ...quick, '--page', '/on', address, alias(address)]);
  assert.equal(bad.status, 3);
  assert.match(bad.err, /not compared, the page keeps going to other addresses: \/on/);
});

test('takes a page with scripts that wait by asking for the time', async (t) => {
  const clocks = ['Date.now()', '+new Date()', 'performance.now()'];
  const wait = clocks.map((now) => `for (const start = ${now}; ${now} - start < 20;);`).join('');
  const directory = await folder(t, {
    'index.html': page(`Text<script>setTimeout(() => { ${wait} }, 100)</script>`),
  });
  const start = performance.now();
  const { status } = await lookdrift(['compare', ...quick, directory, directory]);
  assert.equal(status, 0);
  assert.ok(performance.now() - start < 60_000);
});

test('takes a page that is not finished in time, and says so', async (t) => {
  const address = await site(t, ({ url }, response) => {
    if (url === '/slow.png') {
      return;
    }
    response.setHeader('content-type', 'text/html');
    response.end(page('Text <img src="/slow.png" width="10" height="10">'));
  });
  const { status, err } = await lookdrift(['compare', ...quick, address, alias(address)]);
  assert.equal(status, 0);
  assert.match(err, /still loading after 15 s: \//);
});

test('compares the top of a page that is too large, and says so', async (t) => {
  const directory = await folder(t, {
    'index.html': page('<div style="width: 9000px; height: 900000px; background: #08c">Text'),
  });
  const { status, err } = await lookdrift(['compare', ...quick, directory, directory]);
  assert.equal(status, 3);
  assert.match(err, /^note: cut off at 18750 pixels: \/$/m);
  assert.match(err, /^note: cut off at 2400 pixels from the left: \/$/m);
  assert.match(err, /^note: not compared for the most part, because it is too large: \/$/m);
});
