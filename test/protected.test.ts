import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import type { RequestListener } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { alias, lookdrift, page, quick, site, temporary } from './site.ts';

const password = 'p4ss-wörd';
const ticket = 'tick3t';
const expected = `Basic ${Buffer.from(`me:${password}`).toString('base64')}`;
const secrets = [password, ticket, expected.slice(6), encodeURIComponent(password)];

interface Seen {
  readonly url: string;
  readonly told: string;
}

/** A site that shows its pages only to who is known, and sends one link and one picture elsewhere. */
function guarded(text: string, elsewhere: string, seen: Seen[]): RequestListener {
  return ({ url = '', headers }, response) => {
    seen.push({ url, told: `${headers.authorization ?? ''} ${headers.cookie ?? ''}` });
    const known = headers.authorization === expected && headers.cookie?.includes(`t=${ticket}`);
    if (!known) {
      response.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }).end('Who is there?');
      return;
    }
    if (url === '/away' || url === '/robots.txt') {
      response.writeHead(302, { location: `${elsewhere}landed` }).end();
      return;
    }
    response.writeHead(url === '/sitemap.xml' ? 404 : 200, { 'content-type': 'text/html' });
    const links = `<a href="/away">away</a><img src="${elsewhere}a.png"><img src="/none.png">`;
    response.end(page(`<p>${text}</p>${links}`));
  };
}

test('opens a protected site, and tells its credentials to nobody else', async (t) => {
  const outside: Seen[] = [];
  const other = await site(t, ({ url = '', headers }, response) => {
    outside.push({ url, told: `${headers.authorization ?? ''} ${headers.cookie ?? ''}` });
    const challenge = { 'www-authenticate': 'Basic realm="x"', 'content-type': 'text/html' };
    response.writeHead(401, challenge).end(page('Elsewhere'));
  });
  const elsewhere = other.replace('127.0.0.1', 'localhost');
  const before = await site(t, guarded('Old', elsewhere, []));
  const after = await site(t, guarded('New', elsewhere, []));
  const place = await temporary(t);
  const entry = { user: 'me', password, cookies: { t: ticket } };
  const text = JSON.stringify({ [before]: entry, [after]: entry });
  const file = join(place, 'credentials.json');
  await writeFile(file, text, { mode: 0o600 });

  const report = join(place, 'report.html');
  const args = ['compare', ...quick, '--credentials', file, '--report', report, before, after];
  const compared = await lookdrift(args);
  assert.equal(compared.status, 1, compared.out + compared.err);
  assert.match(compared.out, /1 difference on 1 of/);

  const snapshot = join(place, 'before');
  const environment = { LOOKDRIFT_CREDENTIALS: text };
  const taken = await lookdrift(['take', ...quick, before, snapshot], environment);
  assert.match(taken.out, /1 picture in/);

  assert.ok(outside.some(({ url }) => url === '/landed'));
  assert.ok(outside.some(({ url }) => url === '/a.png'));
  for (const { url, told } of outside) {
    assert.equal(told.trim(), '', url);
  }
  const written = [
    compared.out,
    compared.err,
    taken.out,
    taken.err,
    await readFile(report, 'utf8'),
  ];
  for (const name of await readdir(snapshot)) {
    const content = await readFile(join(snapshot, name));
    written.push((name.endsWith('.gz') ? gunzipSync(content) : content).toString('latin1'));
  }
  for (const secret of secrets) {
    assert.ok(!written.some((one) => one.includes(secret)), secret);
  }
});

test('says that a protected site did not let it in', async (t) => {
  const address = await site(t, guarded('Text', 'http://localhost:1/', []));
  const { status, err } = await lookdrift(['compare', ...quick, address, alias(address)]);
  assert.equal(status, 3);
  assert.match(err, /not compared, the site answers with status 401: \//);
});
