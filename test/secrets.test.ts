import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import type { RequestListener } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { Browsers } from '../src/browsers.ts';
import { toSettings } from '../src/options.ts';
import { Report } from '../src/report.ts';
import { everything } from '../src/robots.ts';
import { LiveSide } from '../src/side.ts';
import { SnapshotWriter } from '../src/snapshot.ts';
import { Summary } from '../src/summary.ts';
import { Veil } from '../src/veil.ts';
import { lookdrift, page, quick, site, temporary } from './site.ts';

const token = 'Zx9&k"<T/7+q=vB2';
const session = `eyJhbGciOiJIUzI1NiJ9.${'cGF5bG9hZA'.repeat(8)}.c2lnbmF0dXJl`;
const password = 'corr&ct "horse"';

function forms(secret: string): string[] {
  const named = secret.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const percent = [...Buffer.from(secret)]
    .map((byte) => `%${byte.toString(16).padStart(2, '0')}`)
    .join('');
  return [
    secret,
    encodeURIComponent(secret),
    encodeURIComponent(secret).toLowerCase(),
    encodeURI(secret),
    named,
    named.replaceAll('&quot;', '&#34;'),
    percent,
    JSON.stringify(secret).slice(1, -1),
    Buffer.from(secret).toString('base64').replace(/=+$/, ''),
    Buffer.from(secret).toString('base64url'),
    Buffer.from(`me:${secret}`).toString('base64').slice(4, -4),
  ];
}

/** A site that repeats what it was told in every place that ends up in the output. */
function repeats(text: string): RequestListener {
  return ({ url = '', headers }, response) => {
    if (!headers.cookie?.includes(session)) {
      response.writeHead(401).end();
      return;
    }
    if (url.startsWith('/none')) {
      response.writeHead(404).end();
      return;
    }
    const inside = (value: string) =>
      value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
    const all = [token, session, password].flatMap((secret) => {
      const [code, basic] = [encodeURIComponent(secret), Buffer.from(`me:${secret}`)];
      return [
        `<a href="/u/${code}">page</a><a href="/search?key=${code}&amp;other=hunter22">query</a>`,
        `<img src="/none/${code}.png"><img src="/none/${basic.toString('base64url')}.png">`,
        ...forms(secret).map((form) => `<p id="${inside(form)}">${text}</p>`),
        `<p class="${inside(secret).replaceAll(' ', '')}">${text}</p>`,
      ];
    });
    response.setHeader('content-type', 'text/html');
    response.end(page(all.join('\n')));
  };
}

test('writes no secret that the page repeats, in any form', async (t) => {
  const [before, after] = [await site(t, repeats('Old')), await site(t, repeats('New text'))];
  const entry = { user: 'me', password, cookies: { t: encodeURIComponent(token), s: session } };
  const environment = {
    LOOKDRIFT_CREDENTIALS: JSON.stringify({ [before]: entry, [after]: entry }),
  };
  const place = await temporary(t);
  const report = join(place, 'report.html');
  const written: string[] = [];
  for (const extra of [[], ['--json']]) {
    const args = ['compare', ...quick, ...extra, '--report', report, before, after];
    const { status, out, err } = await lookdrift(args, environment);
    assert.equal(status, 1, err);
    written.push(out, err, (await readFile(report, 'utf8')).replaceAll(/base64,[^"]*/g, ''));
  }
  const snapshot = join(place, 'before');
  const taken = await lookdrift(['take', ...quick, before, snapshot], environment);
  written.push(taken.out, taken.err);
  for (const name of await readdir(snapshot)) {
    const content = await readFile(join(snapshot, name));
    if (!name.endsWith('.png')) {
      written.push((name.endsWith('.gz') ? gunzipSync(content) : content).toString());
    }
  }
  const compared = await lookdrift(['compare', snapshot, after], environment);
  assert.equal(compared.status, 1, compared.err);
  written.push(compared.out, compared.err);
  const pieces = [...session.split('.'), session.slice(0, 40), session.slice(-40)];
  const bodies = [token, session, password].flatMap(forms);
  for (const secret of [...bodies, ...pieces.filter((piece) => piece.length > 15), 'hunter22']) {
    const at = written.findIndex((one) => one.includes(secret));
    const near = written[at]?.indexOf(secret) ?? 0;
    assert.equal(at, -1, `${secret} in ${at}: ${written[at]?.slice(near - 80, near + 80)}`);
  }
  assert.match(written.join(), /not visited, the address holds a secret: \/u\/\*\*\*/);
  assert.match(written.join(), /the address has a query: \/search\?key=/);
});

test('keeps its own words when a cookie is one of them', async (t) => {
  const listener: RequestListener = (_, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(page('<p class="light">Text</p>'));
  };
  const [before, after] = [await site(t, listener), await site(t, listener)];
  const entry = { cookies: { theme: 'light', mode: 'compared', browser: 'chromium' } };
  const environment = {
    LOOKDRIFT_CREDENTIALS: JSON.stringify({ [before]: entry, [after]: entry }),
  };
  const snapshot = join(await temporary(t), 'before');
  assert.equal((await lookdrift(['take', ...quick, before, snapshot], environment)).status, 0);
  const { status, out, err } = await lookdrift(['compare', '--json', snapshot, after], environment);
  assert.equal(status, 0, err);
  assert.match(out, /"browser":"chromium","width":800,"scheme":"light","state":"compared"/);
  assert.match(err, /^note: the cookie theme is too short to be taken out of what is written$/m);
});

const secret = 'correct horse battery';

function covering(): Veil {
  const veil = new Veil();
  veil.learn({ cookies: { session: secret } });
  return veil;
}

test('takes secrets out at each place where something is written', async (t) => {
  let written = '';
  const output = covering().over({ write: (text) => (written += text) });
  output.write(`a ${secret} b\n`);
  output.json({ note: secret, state: 'failed' });
  assert.equal(written, 'a *** b\n{"note":"***","state":"failed"}\n');

  const place = await temporary(t);
  const file = join(place, 'report.html');
  const summary = new Summary();
  summary.add({ path: `/${secret}`, outcome: { kind: 'failed', reason: secret } });
  const settings = toSettings({}, 0);
  const sides = {
    before: { name: secret, site: undefined },
    after: { name: 'after', site: new URL(`https://x.test/${secret}/`) },
  };
  await new Report(covering()).write(file, summary, settings, sides);
  const report = await readFile(file, 'utf8');
  assert.match(report, /\/\*\*\*/);
  assert.ok(!report.includes(secret) && !report.includes(encodeURI(secret)));

  const snapshot = join(place, 'before');
  const writer = await SnapshotWriter.start(snapshot, false, covering());
  const about = { page: 1, end: 'window' as const, isPartial: false, unsteady: [], notes: [] };
  const elements = [[0, 0, 1, 1, `p.${secret}`, 0]] as const;
  await writer.picture('0001', { ...about, file: Buffer.from(''), elements });
  const failed = { path: '/', kind: 'failed', reason: secret } as const;
  await writer.finish({
    ...{ source: secret, settings, cut: false, folder: false, asked: [secret], pages: [failed] },
  });
  assert.ok(!(await readFile(join(snapshot, 'lookdrift.json'), 'utf8')).includes(secret));
  const boxes = gunzipSync(await readFile(join(snapshot, '0001.json.gz'))).toString();
  assert.equal(boxes, '[[0,0,1,1,"p.***",0]]');
});

test('gives an element the same name whatever the secret in it is', async (t) => {
  const listener: RequestListener = ({ headers }, response) => {
    const name = headers.cookie?.split('=')[1] ?? 'none';
    response.setHeader('content-type', 'text/html');
    response.end(page(`<p id="user-${name.repeat(4)}">Text</p>`));
  };
  const [before, after] = [await site(t, listener), await site(t, listener)];
  const names: string[] = [];
  const browsers = new Browsers();
  t.after(() => browsers.close());
  for (const [address, value] of [
    [before, 'abcdefghijklmnopq'],
    [after, 'zyxwvutsrqponmlkj'],
  ] as const) {
    const veil = new Veil();
    const credentials = { cookies: { session: value } };
    veil.learn(credentials);
    const kind = { isFolder: false, hasOtherNames: false, robots: everything };
    const settings = toSettings({}, 0);
    const site = new URL(address);
    const side = new LiveSide({ browsers, settings, site, credentials, veil, ...kind });
    const visit = await side.visit('/', { browser: 'chromium', width: 400, scheme: 'light' });
    const boxes = visit.kind === 'taken' ? visit.taken.elements : [];
    names.push(boxes.map(([, , , , name]) => name).join());
  }
  assert.deepEqual(names, ['p#user-************', 'p#user-************']);
});
