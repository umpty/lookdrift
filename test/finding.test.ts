import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { addressIn, judgeLink, pathIn, visible } from '../src/address.ts';
import { ask } from '../src/ask.ts';
import { isSameSite, onSite } from '../src/pages.ts';
import { mayVisit, parseRobots } from '../src/robots.ts';
import { parseSitemap } from '../src/sitemap.ts';

const site = new URL('https://example.com/docs/');

test('judges links', () => {
  const expected = {
    'https://example.com/docs/a': 'page',
    'https://example.com/docs': 'page',
    'https://example.com/docs/a.html': 'page',
    'https://example.com/docs/logout-guide': 'page',
    'https://example.com/docs/a?b=1': 'query',
    'https://example.com/other': 'elsewhere',
    'https://example.com/docsearch': 'elsewhere',
    'http://example.com/docs/a': 'elsewhere',
    'https://example.com.evil.test/docs/a': 'elsewhere',
    'mailto:a@example.com': 'elsewhere',
    'javascript:void 0': 'elsewhere',
    'https://example.com/docs/a.PDF': 'file',
    'https://example.com/docs/logout': 'acts',
    'https://example.com/docs/sign-out/': 'acts',
    'https://example.com/docs/log%6fut': 'acts',
    'https://example.com/docs/item/5/delete': 'acts',
    'https://example.com/docs/%E0%A4%A': 'page',
    '': 'elsewhere',
  };
  for (const [address, kind] of Object.entries(expected)) {
    assert.equal(judgeLink(address, site), kind, address);
  }
});

test('turns addresses into paths of the site and back', () => {
  for (const path of ['/', '/a/b', '/a?b=1']) {
    const address = addressIn(path, site);
    assert.ok(address);
    assert.equal(address.href, `https://example.com/docs${path}`);
    assert.equal(pathIn(address, site), path);
  }
  assert.equal(pathIn(new URL('https://example.com/docs'), site), '/');
});

test('gives no address outside the site', () => {
  assert.equal(addressIn('/../secret', site), undefined);
  assert.equal(addressIn('/%2e%2e/secret', site), undefined);
  assert.equal(addressIn('//evil.test/', site)?.href, 'https://example.com/docs/evil.test/');
});

test('shows characters that cannot be seen', () => {
  assert.equal(visible('a\u001b[31m\nb\u202e\u200bc'), 'a\\u{1b}[31m\\u{a}b\\u{202e}\\u{200b}c');
  assert.equal(visible('\u00e9l \u65e5\u672c'), '\u00e9l \u65e5\u672c');
});

const robots = `
User-agent: other
Disallow: /

User-agent: *
Disallow: /private   # not this
Disallow: /*.php$
Disallow: /a/*/edit
Allow: /private/open
Crawl-delay: 2
Disallow:

Sitemap: https://example.com/one.xml
sitemap: /two.xml
`;

test('follows the group for everybody', () => {
  const rules = parseRobots(robots, 'lookdrift');
  const expected = {
    '/': true,
    '/private': false,
    '/private/x': false,
    '/private/open/x': true,
    '/x.php': false,
    '/x.php?a': true,
    '/a/1/edit': false,
    '/a/edit': true,
  };
  for (const [path, allowed] of Object.entries(expected)) {
    assert.equal(mayVisit(rules, path), allowed, path);
  }
  assert.equal(rules.delay, 2);
  assert.deepEqual(rules.sitemaps, ['https://example.com/one.xml', '/two.xml']);
});

test('follows its own group instead when there is one', () => {
  const text = 'User-agent: a\nUser-agent: LookDrift\nDisallow: /b\n\nUser-agent: *\nDisallow: /';
  const rules = parseRobots(text, 'lookdrift');
  assert.equal(mayVisit(rules, '/a'), true);
  assert.equal(mayVisit(rules, '/b'), false);
});

test('waits no longer than it wants and takes no nonsense', () => {
  assert.equal(parseRobots('User-agent: *\nCrawl-delay: 86400', 'x').delay, 10);
  assert.equal(parseRobots('User-agent: *\nCrawl-delay: soon', 'x').delay, 0);
  assert.equal(parseRobots('<html>Disallow: /', 'x').rules.length, 0);
});

test('stays fast on a rule made to be slow', () => {
  const rules = parseRobots(`User-agent: *\nDisallow: /${'*a'.repeat(900)}b`, 'x');
  const start = performance.now();
  assert.equal(mayVisit(rules, `/${'a'.repeat(20_000)}`), true);
  assert.ok(performance.now() - start < 5000);
});

test('knows the other name of a site, and not another port or a connection that is less safe', () => {
  const same: [string, string][] = [
    ['http://example.com', 'https://example.com'],
    ['http://example.com', 'https://www.example.com'],
    ['https://www.example.com', 'https://example.com'],
    ['http://example.com:8080', 'http://www.example.com:8080'],
  ];
  const other: [string, string][] = [
    ['http://example.com:8080', 'http://example.com:8081'],
    ['http://example.com:8080', 'https://example.com'],
    ['http://example.com', 'http://example.com:3000'],
    ['https://example.com', 'http://example.com'],
    ['https://example.com', 'https://shop.example.com'],
  ];
  for (const [one, end] of [...same, ...other]) {
    assert.equal(
      isSameSite(new URL(end), new URL(one)),
      same.some(([a, b]) => a === one && b === end),
    );
  }
});

test('reads sitemaps', () => {
  const pages = `<?xml version="1.0"?><!-- <loc>https://example.com/old</loc> -->
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <url><loc> https://example.com/a?b=1&amp;c=&#50; </loc><image:image><image:loc>https://example.com/i</image:loc></image:image></url>
    <url><loc><![CDATA[https://example.com/b]]></loc></url></urlset>`;
  const addresses = ['https://example.com/a?b=1&c=2', 'https://example.com/b'];
  assert.deepEqual(parseSitemap(pages), { kind: 'pages', addresses });
  const index =
    '<sitemapindex><sitemap><loc>https://example.com/1.xml</loc></sitemap></sitemapindex>';
  assert.deepEqual(parseSitemap(index), {
    kind: 'index',
    addresses: ['https://example.com/1.xml'],
  });
  const list = 'https://example.com/a\nhttps://example.com/b\n';
  assert.deepEqual(parseSitemap(list)?.addresses, [
    'https://example.com/a',
    'https://example.com/b',
  ]);
});

test('sees that a page is not a sitemap', () => {
  assert.equal(parseSitemap('<!doctype html><title>Not found</title>'), undefined);
  assert.equal(parseSitemap(''), undefined);
});

test('finds a server on either address of this machine', async (t) => {
  for (const host of ['127.0.0.1', '::1']) {
    const server = createServer((_, response) => response.end(host));
    server.listen(0, host);
    const isThere = await Promise.race([
      once(server, 'listening').then(() => true),
      once(server, 'error').then(() => false),
    ]);
    if (!isThere) {
      t.diagnostic(`${host} is not on this machine`);
      continue;
    }
    t.after(() => server.close());
    const bound = server.address();
    const port = bound && typeof bound === 'object' ? bound.port : 0;
    const address = new URL(`http://localhost:${port}/`);
    assert.equal((await ask(address, address))?.body, host);
  }
});

test('moves the addresses of the original to a copy', () => {
  const copy = new URL('http://localhost:3000/');
  const hrefs = (addresses: string[]) => onSite(addresses, copy).map(({ href }) => href);
  assert.deepEqual(hrefs(['https://example.com/a', 'https://example.com/b?c']), [
    'http://localhost:3000/a',
    'http://localhost:3000/b?c',
  ]);
  const mixed = ['http://localhost:3000/a', 'https://example.com/b'];
  assert.deepEqual(hrefs(mixed), mixed);
});
