import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type RequestListener, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { Browsers } from '../src/browsers.ts';
import { browserNames } from '../src/settings.ts';
import { folder, lookdrift, page, quick, site, temporary } from './site.ts';

const one = ['--browsers', 'chromium', '--widths', '800'];

function html(response: ServerResponse, body: string, status = 200): void {
  response.writeHead(status, { 'content-type': 'text/html' }).end(body);
}

function away(response: ServerResponse, location: string): void {
  response.writeHead(302, { location }).end();
}

const named = (address: string, name: string) => address.replace('127.0.0.1', name);

test('does not compare a site with itself', async (t) => {
  const old = await site(t, (_, response) => html(response, page('Old')));
  const real = named(old, 'site.localhost');
  const to = await site(t, ({ url = '' }, response) => away(response, new URL(url, real).href));
  const sides: [string, string, RegExp][] = [
    [real, named(to, 'www.site.localhost'), /leads to another site/],
    [real, named(to, 'site.localhost'), /leads to another site/],
    [old, old, /both sides are/i],
    [real, real.slice(0, -1), /both sides are/i],
    [old, named(old, 'localhost'), /both sides are/i],
  ];
  for (const [before, after, message] of sides) {
    const { status, out, err } = await lookdrift(['compare', ...quick, before, after]);
    assert.deepEqual([status, out], [3, ''], err);
    assert.match(err, message);
  }
});

test('sees that both names of a site are one site, and says where a name leads', async (t) => {
  const server = createServer(({ headers, url = '' }, response) => {
    const host = headers.host ?? '';
    if (host.startsWith('www.')) {
      away(response, `http://${host.slice(4)}${url}`);
    } else {
      html(response, page('Text'));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const bound = server.address();
  const port = bound && typeof bound === 'object' ? bound.port : 0;
  const [first, second] = [`http://site.localhost:${port}/`, `http://www.site.localhost:${port}/`];
  const same = await lookdrift(['compare', ...quick, first, second]);
  assert.equal(same.status, 3, same.out + same.err);
  assert.match(same.err, /both sides are/i);
  const other = await folder(t, { 'index.html': page('Text') });
  const { status, err } = await lookdrift(['compare', ...quick, second, other]);
  assert.equal(status, 0, err);
  assert.ok(err.includes(`note: ${second} leads to ${first}`), err);
});

const darks: Record<string, (colour: string) => string> = {
  'a style that a script fetches': () =>
    `<script>fetch('/dark.css').then((all) => all.text()).then((text) => {
      document.head.append(Object.assign(document.createElement('style'), { textContent: text })); })</script>`,
  'a style in its own address': (colour) => {
    const text = `@media (prefers-color-scheme: dark) { body { background: ${colour} } }`;
    const data = Buffer.from(text).toString('base64');
    return `<link rel="stylesheet" href="data:text/css;base64,${data}">`;
  },
  'a script that puts the words together': (colour) =>
    `<script>if (matchMedia('(prefers-color' + '-scheme: dark)').matches) {
      document.documentElement.style.background = '${colour}'; }</script>`,
};

for (const [name, body] of Object.entries(darks)) {
  test(`sees the dark of ${name}`, async (t) => {
    const make = (colour: string) =>
      folder(t, {
        'index.html': page(`Text${body(colour)}`),
        'dark.css': `@media (prefers-color-scheme: dark) { body { background: ${colour} } }`,
      });
    const [before, after] = [await make('#123456'), await make('#654321')];
    const { status, out } = await lookdrift(['compare', ...one, before, after]);
    assert.equal(status, 1, out);
    assert.match(out, /1 page, 2 pictures/);
    assert.match(out, /chromium \/ 800 \/ dark/);
    const snapshot = join(await temporary(t), 'before');
    const taken = await lookdrift(['take', ...one, before, snapshot]);
    assert.match(taken.out, /^1 page, 2 pictures in/);
    assert.equal((await lookdrift(['compare', snapshot, before])).status, 0);
    assert.equal((await lookdrift(['compare', snapshot, after])).status, 1);
  });
}

/** A site with four pages that all lead to one other page while `isOut` says so. */
function session(isOut: () => boolean): RequestListener {
  return ({ url = '' }, response) => {
    if (url === '/login') {
      html(response, page('Log in'));
    } else if (url === '/sitemap.xml') {
      const pages = ['/a', '/b', '/c'].map((path) => `<url><loc>https://x.test${path}</loc></url>`);
      response.end(`<urlset>${pages.join('')}</urlset>`);
    } else if (url === '/robots.txt') {
      response.writeHead(404).end();
    } else if (isOut()) {
      away(response, '/login');
    } else {
      html(response, page(`Page ${url}`));
    }
  };
}

test('is not content when all pages lead to the same other page', async (t) => {
  const [before, after] = [
    await site(
      t,
      session(() => true),
    ),
    await site(
      t,
      session(() => true),
    ),
  ];
  const compared = await lookdrift(['compare', ...quick, before, after]);
  assert.equal(compared.status, 3, compared.out + compared.err);
  assert.match(compared.err, /all lead to \/login.*: \/ {2}\/a {2}\/b {2}and 1 more/);
  const snapshot = join(await temporary(t), 'before');
  const taken = await lookdrift(['take', ...quick, before, snapshot]);
  assert.equal(taken.status, 3, taken.out + taken.err);
  assert.match(taken.err, /all lead to \/login/);
  assert.equal((await lookdrift(['compare', snapshot, after])).status, 3);
});

test('is not content when a page that was asked for leads elsewhere', async (t) => {
  const listener: RequestListener = ({ url = '' }, response) => {
    if (url === '/old') {
      away(response, '/new');
    } else if (url === '/slash') {
      away(response, '/slash/');
    } else {
      html(response, page('Text'));
    }
  };
  const [before, after] = [await site(t, listener), await site(t, listener)];
  const old = await lookdrift(['compare', ...quick, '--page', '/old', before, after]);
  assert.equal(old.status, 3, old.err);
  assert.match(old.err, /leads to \/new: \/old/);
  const slash = await lookdrift(['compare', ...quick, '--page', '/slash', before, after]);
  assert.equal(slash.status, 0, slash.err);
  const snapshot = join(await temporary(t), 'before');
  const taken = await lookdrift(['take', ...quick, '--page', '/old', before, snapshot]);
  assert.equal(taken.status, 3, taken.err);
});

test('is not content when a page of a snapshot leads elsewhere now', async (t) => {
  let isOut = false;
  const listener: RequestListener = ({ url = '' }, response) => {
    if (isOut && url === '/a') {
      away(response, '/b');
    } else {
      html(response, page('<a href="/a">a</a> <a href="/b">b</a>'));
    }
  };
  const address = await site(t, listener);
  const snapshot = join(await temporary(t), 'before');
  assert.equal((await lookdrift(['take', ...quick, address, snapshot])).status, 0);
  isOut = true;
  const { status, err } = await lookdrift(['compare', snapshot, address]);
  assert.equal(status, 3, err);
  assert.match(err, /before shows a page, after leads to \/b: \/a\n/);
});

test('takes a page with and without .html for one page of a folder', async (t) => {
  const pages: Record<string, string> = {
    '/': '<a href="/about">about</a> <a href="/team">team</a>',
    '/about': 'About',
    '/team': 'Team',
  };
  const live: RequestListener = ({ url = '' }, response) => {
    const body = pages[url];
    html(response, page(body ?? 'None'), body === undefined ? 404 : 200);
  };
  const address = await site(t, live);
  const dist = await folder(t, {
    'index.html': page(pages['/'] ?? ''),
    'about.html': page('About'),
    'team/index.html': page('Team'),
  });
  const forth = await lookdrift(['compare', ...quick, address, dist]);
  assert.equal(forth.status, 0, forth.out + forth.err);
  assert.match(forth.out, /3 pages, 3 pictures/);
  const back = await lookdrift(['compare', ...quick, dist, address]);
  assert.equal(back.status, 0, back.out + back.err);
  for (const [source, target] of [
    [address, dist],
    [dist, address],
  ] as const) {
    const snapshot = join(await temporary(t), 'before');
    await lookdrift(['take', ...quick, source, snapshot]);
    const { status, out, err } = await lookdrift(['compare', snapshot, target]);
    assert.equal(status, 0, out + err);
    assert.match(out, /3 pages, 3 pictures/);
  }
  await writeFile(join(dist, 'about.html'), page('About us'));
  const changed = await lookdrift(['compare', ...quick, address, dist]);
  assert.equal(changed.status, 1);
  assert.match(changed.out, /1 difference on 1 of 3 pages/);
});

test('says that a page came when a site without a folder shows both names', async (t) => {
  const start = (known: readonly string[]) =>
    site(t, ({ url = '' }, response) => {
      const links = known.map((path) => `<a href="${path}">x</a>`).join('');
      html(response, page(links), known.includes(url) || url === '/' ? 200 : 404);
    });
  const [before, after] = [await start(['/about.html']), await start(['/about'])];
  const { status, out } = await lookdrift(['compare', ...quick, before, after]);
  assert.equal(status, 1);
  assert.match(out, /new page\n {2}\/about\n/);
  assert.match(out, /page gone\n {2}\/about\.html\n/);
});

test('remembers a page that was asked for and is not there', async (t) => {
  const directory = await folder(t, { 'index.html': page('Text') });
  const snapshot = join(await temporary(t), 'before');
  const args = ['take', ...quick, '--page', '/', '--page', '/none', directory, snapshot];
  const { status, err } = await lookdrift(args);
  assert.equal(status, 3, err);
  assert.match(err, /not there: \/none/);
  const compared = await lookdrift(['compare', snapshot, directory]);
  assert.equal(compared.status, 3, compared.out + compared.err);
  assert.match(compared.err, /: \/none/);
});

test('is not content with the first hundred pages unless that was asked for', async (t) => {
  const listener: RequestListener = ({ url = '' }, response) => {
    if (url === '/sitemap.xml') {
      const pages = Array.from({ length: 101 }, (_, at) => `<url><loc>/p${at}</loc></url>`);
      response.end(`<urlset>${pages.join('')}</urlset>`);
    } else if (url === '/') {
      html(response, page('Text'));
    } else {
      response.writeHead(404).end();
    }
  };
  const sides = [await site(t, listener), await site(t, listener)];
  const stopped = await lookdrift(['compare', ...quick, ...sides]);
  assert.equal(stopped.status, 3, stopped.err);
  assert.match(stopped.err, /not visited, over the limit of 100 pages: \/p99 {2}\/p100\n/);
  const chosen = await lookdrift(['compare', ...quick, '--max-pages', '2', ...sides]);
  assert.equal(chosen.status, 0, chosen.err);
});

test('sees the status of the page that a script goes on to', async (t) => {
  const listener: RequestListener = ({ url = '' }, response) => {
    if (url === '/broken') {
      html(response, page('Sorry'), 500);
    } else {
      html(response, page('<script>location.replace("/broken")</script>'));
    }
  };
  const sides = [await site(t, listener), await site(t, listener)];
  const { status, err } = await lookdrift(['compare', ...quick, '--page', '/', ...sides]);
  assert.equal(status, 3, err);
  assert.match(err, /not compared, the site answers with status 500: \//);
});

test('says where a page changes by itself, and in which browser', async (t) => {
  let visits = 0;
  const listener: RequestListener = (_, response) => {
    const text = (++visits * 7919).toString(36);
    html(response, page(`<h1>Title</h1><p class="tip">${text}</p>`));
  };
  const sides = [await site(t, listener), await site(t, listener)];
  const { status, err } = await lookdrift(['compare', ...quick, ...sides]);
  assert.equal(status, 0, err);
  assert.match(err, /p\.tip changes by itself.*\d+x\d+ at \d+,\d+.*: \/.*chromium \/ 800 \/ light/);
  const snapshot = join(await temporary(t), 'before');
  const taken = await lookdrift(['take', ...quick, sides[0] ?? '', snapshot]);
  assert.match(taken.err, /p\.tip changes by itself.*chromium \/ 800 \/ light/);
});

test('is not content when only a later look fails', async (t) => {
  const start = () =>
    site(t, (request, response) => {
      const isDark = request.url === '/' && request.headers['sec-ch-prefers-color-scheme'];
      const script = `<script>if (matchMedia('(prefers-color-scheme: dark)').matches &&
        location.pathname === '/') location.replace('/broken')</script>`;
      const status = request.url === '/broken' || isDark ? 500 : 200;
      html(response, page(`Text${script}`), status);
    });
  const sides = [await start(), await start()];
  const { status, out, err } = await lookdrift(['compare', ...one, '--page', '/', ...sides]);
  assert.equal(status, 3, out + err);
  assert.match(out, /1 page, 1 picture/);
  assert.match(err, /status 500: \/.*chromium \/ 800 \/ dark/);
  const gone = () =>
    site(t, ({ url }, response) => {
      const script = `<script>if (innerWidth > 1000 && location.pathname === '/')
        location.replace('/none')</script>`;
      html(response, page(`Text${script}`), url === '/none' ? 404 : 200);
    });
  const wide = ['--browsers', 'chromium', '--widths', '800,1200', '--schemes', 'light'];
  const args = ['compare', ...wide, '--page', '/', await gone(), await gone()];
  const missing = await lookdrift(args);
  assert.equal(missing.status, 3, missing.out + missing.err);
  assert.match(missing.err, /chromium \/ 1200 \/ light/);
});

test('names what was removed', async (t) => {
  const text = '<p>First</p><p>Second</p>';
  const before = await folder(t, {
    'index.html': page(`${text}<button class="buy">Buy</button>`),
  });
  const after = await folder(t, { 'index.html': page(text) });
  const { out } = await lookdrift(['compare', ...quick, before, after]);
  assert.match(out, /^removed {2}button\.buy$/m);
  const back = await lookdrift(['compare', ...quick, after, before]);
  assert.match(back.out, /^added {2}button\.buy$/m);
});

test('does not call a page equal that is empty on both sides', async (t) => {
  const listener: RequestListener = ({ url }, response) => {
    if (url === '/app.js') {
      response.writeHead(404).end();
    } else {
      const root = '<div id="root" style="min-height: 100vh"></div><script src="/app.js"></script>';
      html(response, page(root));
    }
  };
  const [before, after] = [await site(t, listener), await site(t, listener)];
  const { status, err } = await lookdrift(['compare', ...quick, '--page', '/', before, after]);
  assert.equal(status, 3, err);
  assert.match(err, /there is nothing to see/);
  const snapshot = join(await temporary(t), 'before');
  const taken = await lookdrift(['take', ...quick, '--page', '/', before, snapshot]);
  assert.equal(taken.status, 3, taken.err);
});

test('does not take one page for another when a link was visited', async (t) => {
  const links = (last: string) =>
    ['One', 'Two', 'Three', last]
      .map((name) => `<a href="/${name.toLowerCase()}.html">${name}</a>`)
      .join(' ');
  const make = (last: string) => {
    const names = ['index', 'one', 'two', 'three', last.toLowerCase()];
    return folder(
      t,
      Object.fromEntries(
        names.map((name) => [`${name}.html`, page(`${links(last)} <p>${name}</p>`)]),
      ),
    );
  };
  const looks = ['--browsers', 'firefox', '--widths', '390,800', '--schemes', 'light'];
  const blog = await make('Blog');
  const [before, after] = [await serveTwice(t, blog), await serveTwice(t, blog)];
  const same = await lookdrift(['compare', ...looks, '--jobs', '2', before, after]);
  assert.deepEqual([same.status, same.err], [0, '']);
  const snapshot = join(await temporary(t), 'before');
  const taken = await lookdrift(['take', ...looks, '--jobs', '2', before, snapshot]);
  assert.deepEqual([taken.status, taken.err], [0, '']);
});

/** A folder as a site that is running, which is looked at more often than a folder. */
async function serveTwice(t: Parameters<typeof site>[0], directory: string): Promise<string> {
  return site(t, async ({ url = '' }, response) => {
    const name = url === '/' ? '/index.html' : url;
    const text = await readFile(join(directory, name), 'utf8').catch(() => undefined);
    html(response, text ?? 'None', text === undefined ? 404 : 200);
  });
}

const isLinux = process.platform === 'linux';

test('keeps the credentials from the browsers', { skip: !isLinux }, async (t) => {
  process.env['LOOKDRIFT_CREDENTIALS'] = '{"marked": {}}';
  t.after(() => {
    delete process.env['LOOKDRIFT_CREDENTIALS'];
  });
  const browsers = new Browsers();
  t.after(() => browsers.close());
  for (const name of browserNames) {
    await browsers.get(name);
  }
  const all = await Promise.all(
    (await readdir('/proc'))
      .filter((name) => /^\d+$/.test(name))
      .map((name) => readFile(`/proc/${name}/environ`, 'utf8').catch(() => '')),
  );
  assert.ok(all.some((text) => text.includes('PATH=')));
  assert.ok(!all.some((text) => text.includes('"marked"')));
});
