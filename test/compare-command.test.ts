import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { isAdvert, isCounter } from '../src/noise.ts';
import { folder, lookdrift, page, paragraphs, quick, results, site } from './site.ts';

const restless = `
<style>@keyframes turn { to { transform: rotate(1turn) } } i { display: block; width: 40px; height: 40px;
  background: linear-gradient(red, blue); animation: turn 1s linear infinite } #late { opacity: 0; transition: opacity 1s }
  #late.on { opacity: 1 }</style>
<i></i><p id="clock"></p><p id="tip"></p><p id="slide"></p><input autofocus value="text"><canvas id="art" width="80" height="40"></canvas>
<video src="none.mp4" autoplay muted loop></video><div style="height: 2000px"></div><p id="late">Late</p>
<script>
const show = () => { clock.textContent = new Date().toISOString(); };
show(); setInterval(show, 10);
tip.textContent = 'Tip ' + Math.random();
let at = 0; setInterval(() => { slide.textContent = 'Slide ' + (at++ % 5); }, 700);
new IntersectionObserver(([entry]) => entry.isIntersecting && late.classList.add('on')).observe(late);
const draw = () => { const pen = art.getContext('2d'); pen.fillStyle = 'hsl(' + performance.now() / 10 + ' 90% 50%)';
  pen.fillRect(0, 0, 80, 40); requestAnimationFrame(draw); }; draw();
</script>`;

test('finds no difference in a restless page, in every browser', async (t) => {
  const directory = await folder(t, { 'index.html': page(restless) });
  const { status, out, err } = await lookdrift(['compare', '--json', directory, directory]);
  const all = results(out);
  assert.equal(all.length, 9);
  for (const result of all) {
    assert.deepEqual([result['changes'], result['unsteady']], [[], 0], out + err);
    assert.deepEqual(result['notes'], ['film not played']);
  }
  assert.equal(status, 0, out + err);
});

test('finds a small change in every browser, width and scheme', async (t) => {
  const style = `:root { color-scheme: light dark }`;
  const dot = '<div style="width: 1px; height: 1px; background: #808080"></div>';
  const before = await folder(t, { 'index.html': page(paragraphs(5), style) });
  const after = await folder(t, { 'index.html': page(`${paragraphs(5)}${dot}`, style) });
  const { status, out } = await lookdrift(['compare', before, after]);
  assert.equal(status, 1);
  assert.match(out, /in every browser and width/);
  assert.match(out, /1 difference on 1 of 1 page, 18 pictures\nReport in /);
});

test('names the element, and the pages a change is on', async (t) => {
  const files = (login: string) =>
    Object.fromEntries(
      ['index', 'a', 'b', 'c', 'd'].map((name) => [
        `${name}.html`,
        page(`<header>Shop <a class="login" href="/">${login}</a></header><main>${name}</main>`),
      ]),
    );
  const [before, after] = [await folder(t, files('Log in')), await folder(t, files('Sign in'))];
  const { status, out, err } = await lookdrift(['compare', ...quick, before, after]);
  assert.equal(status, 1);
  assert.match(
    out,
    /^changed {2}header a\.login\n {2}\/ {2}\/a\.html {2}\/b\.html {2}and 2 more\n/,
  );
  assert.match(out, /1 difference on 5 of 5 pages, 5 pictures/);
  const report = /Report in (.*)\n$/.exec(out)?.[1] ?? '';
  assert.equal((await readFile(report, 'utf8')).match(/<img /g)?.length, 2);
  assert.equal(err, '');
});

test('shows what came and not what moved', async (t) => {
  const before = await folder(t, { 'index.html': page(paragraphs(30)) });
  const banner = '<div class="banner" style="height: 80px; background: #fd0">Sale</div>';
  const after = await folder(t, { 'index.html': page(banner + paragraphs(30)) });
  const { out } = await lookdrift(['compare', '--json', ...quick, before, after]);
  assert.deepEqual(results(out)[0]?.['changes'], [
    {
      kind: 'added',
      before: { x: 0, y: 0, width: 800, height: 0 },
      after: { x: 0, y: 0, width: 800, height: 80 },
      element: 'div.banner',
    },
  ]);
});

test('tells new and gone pages, and answers that changed', async (t) => {
  const before = await site(t, ({ url }, response) => {
    response.setHeader('content-type', 'text/html');
    response.statusCode = url === '/new' ? 404 : 200;
    response.end(page(`<a href="/old">old</a><a href="/broken">broken</a>`));
  });
  const after = await site(t, ({ url }, response) => {
    response.setHeader('content-type', 'text/html');
    response.statusCode = { '/old': 404, '/broken': 500 }[url ?? ''] ?? 200;
    response.end(page(`<a href="/new">old</a><a href="/broken">broken</a>`));
  });
  const { status, out } = await lookdrift(['compare', ...quick, before, after]);
  assert.equal(status, 1);
  assert.match(out, /new page\n {2}\/new\n/);
  assert.match(out, /page gone\n {2}\/old\n/);
  assert.match(out, /before shows a page, after the site answers with status 500\n {2}\/broken/);
});

test('takes out what changes at every visit, and says so', async (t) => {
  let visits = 0;
  const start = (extra: string) => {
    return site(t, (_, response) => {
      response.setHeader('content-type', 'text/html');
      const advert = `<div style="background: #fd0">Buy ${(++visits * 7919).toString(36)}</div>`;
      response.end(page(`${paragraphs(3)}${advert}${paragraphs(3)}${extra}`));
    });
  };
  const [one, other] = [await start(''), await start('')];
  const same = await lookdrift(['compare', ...quick, one, other]);
  assert.equal(same.status, 0, same.out);
  assert.match(same.err, /^note: a part changes by itself and was not compared: \/$/m);
  const changed = await lookdrift(['compare', ...quick, one, await start('<b>More</b>')]);
  assert.equal(changed.status, 1);
  assert.match(changed.out, /1 difference on/);
});

test('does not call a page equal that never holds still', async (t) => {
  let visits = 0;
  const address = await site(t, (_, response) => {
    response.setHeader('content-type', 'text/html');
    const colour = `hsl(${++visits * 47} 90% 50%)`;
    response.end(page(`<div style="height: 800px; background: ${colour}"></div>`));
  });
  const { status, err } = await lookdrift(['compare', ...quick, address, address]);
  assert.equal(status, 3);
  assert.match(err, /not compared, most of it changes by itself: \//);
});

test('says that there is nothing to see', async (t) => {
  const directory = await folder(t, {
    'index.html': '<!doctype html><script src="/a.js"></script>',
  });
  const { err } = await lookdrift(['compare', ...quick, directory, directory]);
  assert.match(err, /^note: there is nothing to see: \/$/m);
  assert.match(err, /^note: not loaded: \/a\.js: \/$/m);
});

test('does not call it done when a page that was asked for is not there', async (t) => {
  const directory = await folder(t, { 'index.html': page('Text') });
  const args = ['compare', ...quick, '--page', '/', '--page', '/none', directory, directory];
  assert.equal((await lookdrift(args)).status, 3);
});

test('says when nothing could be compared', async (t) => {
  const broken = await site(t, (_, response) => {
    response.statusCode = 503;
    response.end();
  });
  const { status, out, err } = await lookdrift(['compare', ...quick, broken, broken]);
  assert.equal(status, 3);
  assert.match(out, /Nothing was compared/);
  assert.match(err, /not compared, the site answers with status 503: \//);
});

test('follows links on the site only, keeps to robots.txt and says what it left out', async (t) => {
  const asked: string[] = [];
  const address = await site(t, ({ url = '' }, response) => {
    asked.push(url);
    if (url === '/robots.txt') {
      response.end('User-agent: *\nDisallow: /closed');
      return;
    }
    response.setHeader('content-type', 'text/html');
    const links = ['/a', '/closed', '/a?sort=up', '/logout', 'https://example.com/', '/file.pdf'];
    response.end(page(links.map((link) => `<a href="${link}">${link}</a>`).join(' ')));
  });
  const open = await lookdrift(['compare', ...quick, address, address]);
  assert.equal(open.status, 0);
  assert.match(open.out, /3 pages/);
  assert.ok(!asked.includes('/logout') && !asked.includes('/file.pdf'));
  assert.match(open.err, /the address has a query: \/a\?sort=up/);
  assert.match(open.err, /the link may do something: \/logout/);
  const named = address.replace('127.0.0.1', 'lookdrift.localhost');
  const local = await lookdrift(['compare', ...quick, '--page', '/a', named, address]);
  assert.match(local.out, /1 page,/);
});

test('uses a sitemap and stops at the limit, and says so', async (t) => {
  const address = await site(t, ({ url = '' }, response) => {
    if (url === '/sitemap.xml') {
      const pages = ['/a', '/b', '/c'].map(
        (path) => `<url><loc>https://www.test${path}</loc></url>`,
      );
      response.end(`<urlset>${pages.join('')}</urlset>`);
      return;
    }
    response.statusCode = url === '/robots.txt' ? 404 : 200;
    response.setHeader('content-type', 'text/html');
    response.end(page('<a href="/hidden">hidden</a>'));
  });
  const args = ['compare', ...quick, '--exclude', '/b*', '--max-pages', '2', address, address];
  const { status, out, err } = await lookdrift(args);
  assert.equal(status, 0);
  assert.match(out, /2 pages, 2 pictures/);
  assert.match(err, /note: excluded: \/b\n/);
  assert.match(err, /note: not visited, over the limit of 2 pages: \/c\n/);
});

test('is not a visit: loads no film and lets nothing count it', async (t) => {
  const asked: string[] = [];
  const address = await site(t, ({ url = '' }, response) => {
    asked.push(url);
    response.setHeader('content-type', 'text/html');
    const count = '<script>navigator.sendBeacon("/count", "1")</script>';
    response.end(page(`Text<video src="/film.mp4" autoplay muted></video>${count}`));
  });
  const { status, err } = await lookdrift(['compare', ...quick, '--page', '/', address, address]);
  assert.deepEqual([status, err], [0, 'note: film not played: /\n']);
  assert.ok(asked.includes('/'));
  assert.ok(!asked.includes('/film.mp4') && !asked.includes('/count'), asked.join());
});

test('names files that did not load', async (t) => {
  const body = '<link rel="stylesheet" href="/docs/none.css?key=hunter2">Text';
  const directory = await folder(t, { 'index.html': page(body), 'ok.css': '' });
  const { status, err } = await lookdrift(['compare', ...quick, directory, directory]);
  assert.equal(status, 0);
  assert.match(err, /^note: not loaded: \/docs\/none\.css: \/$/m);
  assert.ok(!err.includes('hunter2'));
});

test('publishes a folder under its base', async (t) => {
  const directory = await folder(t, {
    'index.html': page('<link rel="stylesheet" href="/docs/a.css">Text'),
    'a.css': 'body { color: red }',
  });
  const args = ['compare', ...quick, '--base', '/docs', directory, directory];
  const { status, err } = await lookdrift(args);
  assert.deepEqual([status, err], [0, '']);
});

test('hides what it is told to', async (t) => {
  const body = (text: string) => page(`<div class="news">${text}</div>${paragraphs(2)}`);
  const before = await folder(t, { 'index.html': body('One') });
  const after = await folder(t, { 'index.html': body('Two') });
  const { status, err } = await lookdrift(['compare', ...quick, '--hide', '.news', before, after]);
  assert.deepEqual([status, err], [0, 'note: hidden: .news: /\n']);
  const found = await lookdrift([
    ...['compare', '--json', ...quick, '--hide', '.news', before],
    await folder(t, { 'index.html': `${body('Two')}<b>More</b>` }),
  ]);
  assert.match(found.out, /"element":"b"/);
  const wrong = await lookdrift(['compare', ...quick, '--hide', 'p {', before, after]);
  assert.equal(wrong.status, 2);
  assert.match(wrong.err, /--hide takes a CSS selector, not 'p \{'/);
});

test('hides a known cookie notice unless told not to, and says so', async (t) => {
  const body = (text: string) =>
    page(`<div id="onetrust-consent-sdk"><p>${text}</p></div>${paragraphs(2)}`);
  const before = await folder(t, { 'index.html': body('One') });
  const after = await folder(t, { 'index.html': body('Two') });
  const hidden = await lookdrift(['compare', ...quick, before, after]);
  assert.equal(hidden.status, 0);
  assert.match(hidden.err, /note: cookie notice of OneTrust hidden: \//);
  const shown = await lookdrift(['compare', ...quick, '--show-notices', before, after]);
  assert.equal(shown.status, 1);
});

test('shows the whole of a page that scrolls inside itself', async (t) => {
  const body = (end: string) =>
    page(`<main>${paragraphs(80)}<p>${end}</p></main>`, 'main { height: 100vh; overflow: auto }');
  const before = await folder(t, { 'index.html': body('One') });
  const after = await folder(t, { 'index.html': body('Two') });
  const { status, out } = await lookdrift(['compare', ...quick, before, after]);
  assert.equal(status, 1, out);
});

test('goes along with a site that has moved to its other name, and not to another site', async (t) => {
  const end = await site(t, (_, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(page('Here'));
  });
  const to = (address: string) =>
    site(t, ({ url = '' }, response) => {
      response.writeHead(302, { location: new URL(url, address).href }).end();
    });
  const [old, other] = [await to(end), await to(end.replace('127.0.0.1', 'localhost'))];
  const moved = await lookdrift(['compare', ...quick, old, end]);
  assert.equal(moved.status, 0, moved.err);
  const away = await lookdrift(['compare', ...quick, other, end]);
  assert.equal(away.status, 3);
  assert.match(
    away.err,
    /^lookdrift: http:.* leads to another site\. Give the address of that one$/m,
  );
});

test('refuses what it cannot compare', async (t) => {
  const empty = await folder(t, { 'readme.txt': 'text' });
  const good = await folder(t, { 'index.html': page('') });
  const wrong: [string[], RegExp][] = [
    [[good, `${good}/none`], /none does not exist/],
    [[good, `${good}/index.html`], /is a file\. Give the folder/],
    [[good, empty], /holds no HTML files/],
    [[good, 'localhost:3000'], /For a site write http:\/\/localhost:3000/],
    [[good, 'https://me:hunter2@example.com'], /no user or password/],
    [[good, 'https://example.com/?token=hunter2'], /choose pages with --page/],
    [[good, 'https://example.com/a.html'], /site, https:\/\/example\.com\/, and choose/],
    [[good, 'https://'], /look like https:\/\/example\.com/],
  ];
  for (const [args, message] of wrong) {
    const { status, out, err } = await lookdrift(['compare', ...quick, ...args]);
    assert.deepEqual([status, out], [2, ''], err);
    assert.match(err, message);
    assert.match(err, /\nusage: lookdrift compare /);
    assert.ok(!err.includes('hunter2'));
  }
});

test('knows advertisements and counters by their host', () => {
  assert.ok(isAdvert('doubleclick.net') && isAdvert('ad.g.doubleclick.net'));
  assert.ok(isCounter('www.google-analytics.com'));
  assert.ok(!isAdvert('notdoubleclick.net') && !isAdvert('doubleclick.net.example.com'));
  assert.ok(!isCounter('example.com') && !isAdvert(''));
});
