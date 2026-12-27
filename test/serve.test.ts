import assert from 'node:assert/strict';
import { readdir, symlink, writeFile } from 'node:fs/promises';
import { get, request } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { listPages, serve } from '../src/serve.ts';
import { folder, temporary } from './site.ts';

interface Answer {
  readonly status: number;
  readonly location: string | undefined;
  readonly type: string | undefined;
  readonly body: string;
}

/** Asks for a path exactly as it is written. */
function ask(address: URL, path: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const { hostname, port } = address;
    request({ hostname, port, path }, (response) => {
      let body = '';
      response.on('data', (data) => {
        body += data;
      });
      response.on('end', () => {
        const { location, 'content-type': type } = response.headers;
        resolve({ status: response.statusCode ?? 0, location, type, body });
      });
    })
      .on('error', reject)
      .end();
  });
}

const files = {
  'index.html': 'start',
  'about.html': 'about',
  'docs/index.html': 'docs',
  'docs/a b.html': 'space',
  '404.html': 'missing',
  'style.css': 'css',
  'node_modules/x/index.html': 'module',
  '.hidden/index.html': 'hidden',
};

test('serves a folder the way a host of static sites does', async (t) => {
  const server = await serve(await folder(t, files), '/');
  t.after(() => server.close());
  const expected: Record<string, [number, string]> = {
    '/': [200, 'start'],
    '/about': [200, 'about'],
    '/about.html?x=1': [200, 'about'],
    '/docs/': [200, 'docs'],
    '/docs/a%20b': [200, 'space'],
    '/none': [404, 'missing'],
    '/%': [404, 'missing'],
    '/style.css': [200, 'css'],
  };
  for (const [path, [status, body]] of Object.entries(expected)) {
    const answer = await ask(server.address, path);
    assert.deepEqual([answer.status, answer.body], [status, body], path);
  }
  const redirect = await ask(server.address, '/docs');
  assert.deepEqual([redirect.status, redirect.location], [301, './docs/']);
  assert.equal((await ask(server.address, '/style.css')).type, 'text/css; charset=utf-8');
});

test('serves under its base only', async (t) => {
  const server = await serve(await folder(t, files), '/site/');
  t.after(() => server.close());
  assert.equal(server.address.pathname, '/site/');
  assert.equal((await ask(server.address, '/site/about')).body, 'about');
  assert.equal((await ask(server.address, '/about')).status, 404);
});

test('never serves a file outside the folder', async (t) => {
  const outside = join(await temporary(t), 'secret.html');
  await writeFile(outside, 'hunter2');
  const directory = await folder(t, { 'index.html': 'start', 'deep/index.html': 'deep' });
  if (process.platform !== 'win32') {
    await symlink(outside, join(directory, 'link.html'));
  }
  const server = await serve(directory, '/');
  t.after(() => server.close());
  const climb = `${'../'.repeat(30)}${outside.replaceAll('\\', '/').replace(/^\w:/, '')}`;
  const paths = [
    `/${climb}`,
    `/deep/${climb}`,
    `/${climb.replaceAll('../', '%2e%2e/')}`,
    `/${climb.replaceAll('../', '..%2f')}`,
    `/${climb.replaceAll('../', '..%5c')}`,
    '/link',
    '/link.html',
    '/deep/%00',
  ];
  for (const path of paths) {
    const answer = await ask(server.address, path);
    assert.equal(answer.status, 404, path);
    assert.ok(!answer.body.includes('hunter2'), path);
  }
});

test('lists the pages of a folder', async (t) => {
  const pages = ['/', '/404.html', '/about.html', '/docs/', '/docs/a%20b.html'];
  assert.deepEqual(await listPages(await folder(t, files)), pages);
});

test('lists what links in a folder lead to, once and only inside it', async (t) => {
  if (process.platform === 'win32') {
    t.skip('links need rights that a test does not have');
    return;
  }
  const directory = await folder(t, { 'index.html': 'start', 'v2/index.html': 'new' });
  const outside = await folder(t, { 'index.html': 'outside' });
  await symlink('v2', join(directory, 'latest'));
  await symlink('index.html', join(directory, 'home.html'));
  await symlink('.', join(directory, 'v2', 'again'));
  await symlink(outside, join(directory, 'other'));
  await symlink('nowhere', join(directory, 'gone.html'));
  assert.deepEqual(await listPages(directory), ['/', '/home.html', '/v2/']);
});

test('closes a file when nobody waits for the rest of it', async (t) => {
  if (process.platform === 'win32') {
    t.skip('nothing tells there which files are open');
    return;
  }
  const directory = await folder(t, { 'large.png': 'x'.repeat(30_000_000) });
  const server = await serve(directory, '/');
  t.after(() => server.close());
  const opened = async () => (await readdir('/dev/fd')).length;
  const before = await opened();
  for (let visit = 0; visit < 20; visit++) {
    await new Promise<void>((resolve, reject) => {
      get(new URL('large.png', server.address), (response) => {
        response.once('data', () => response.destroy());
        response.once('close', resolve);
      }).on('error', reject);
    });
  }
  // The other end of a connection hears a moment later that it was closed.
  for (let wait = 0; wait < 100 && (await opened()) > before + 2; wait++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok((await opened()) <= before + 2, `${before} before and ${await opened()} after`);
});
