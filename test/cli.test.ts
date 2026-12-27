import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { openSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { run } from '../src/run.ts';
import { folder, page, quick, site, temporary } from './site.ts';

function start(...args: string[]) {
  return spawnSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8' });
}

test('prints the version', () => {
  const { status, stdout } = start('--version');
  assert.equal(status, 0);
  assert.match(stdout, /^\d+\.\d+\.\d+\n$/);
});

test('prints help for every command, with every option', () => {
  assert.match(start('--help').stdout, /^usage: lookdrift <command>/);
  for (const topic of ['compare', 'take', 'setup']) {
    const { status, stdout } = start(topic, '--help');
    assert.equal(status, 0);
    assert.match(stdout, new RegExp(`^usage: lookdrift ${topic} `));
    assert.match(stdout, /exit codes: 0 /);
    for (const [option] of stdout.matchAll(/(?<=^ {2}(?:-\w, )?)--[a-z-]+/gm)) {
      const { stderr } = start(topic, option, 'x', 'y', 'z', 'too many');
      assert.doesNotMatch(stderr, /Unknown option/, `${topic} ${option}`);
    }
  }
});

test('refuses a wrong call with exit code 2', () => {
  const { status, stdout, stderr } = start('compare', 'one');
  assert.deepEqual([status, stdout], [2, '']);
  assert.equal(stderr.split('\n')[0], 'lookdrift: <after> is missing');
});

test('stops quietly when output is closed', async () => {
  const child = spawn(process.execPath, ['src/cli.ts', '--help'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.destroy();
  let errors = '';
  child.stderr.on('data', (data) => {
    errors += data;
  });
  const [status] = await once(child, 'close');
  assert.deepEqual([status, errors], [0, '']);
});

test('reports output that cannot be written', () => {
  const result = spawnSync(process.execPath, ['src/cli.ts', '--help'], {
    stdio: ['ignore', openSync(devNull, 'r'), 'pipe'],
    encoding: 'utf8',
  });
  assert.equal(result.status, 3);
  assert.match(result.stderr, /^lookdrift: /);
});

test('says how to install a browser that is missing, and installs it', async (t) => {
  const directory = await folder(t, { 'index.html': page('Text') });
  const args = ['src/cli.ts', 'compare', ...quick, directory, directory];
  const missing = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(directory, 'none') },
  });
  assert.equal(missing.status, 3);
  const command = /^lookdrift: chromium is not installed\..* with: lookdrift (.*)$/m;
  const [, advice = ''] = command.exec(missing.stderr) ?? assert.fail(missing.stderr);
  const { status, stderr } = start(...advice.split(' '), '--browsers', 'chromium');
  assert.equal(status, 0, stderr);
});

test('says that the browsers could not be installed', async (t) => {
  const args = ['src/cli.ts', 'setup', '--browsers', 'firefox'];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    env: {
      ...process.env,
      PLAYWRIGHT_BROWSERS_PATH: await temporary(t),
      PLAYWRIGHT_DOWNLOAD_HOST: 'http://127.0.0.1:1',
    },
  });
  assert.deepEqual([status, stdout], [3, '']);
  assert.match(stderr, /^lookdrift: the browsers are not ready/m);
  assert.doesNotMatch(stderr, /^\s+at /m);
});

test('writes the report into the current folder when there is something to show', async (t) => {
  const before = await folder(t, { 'index.html': page('One') });
  const after = await folder(t, { 'index.html': page('Two') });
  const place = await temporary(t);
  const compare = (...sides: string[]) =>
    spawnSync(process.execPath, [resolve('src/cli.ts'), 'compare', ...quick, ...sides], {
      encoding: 'utf8',
      cwd: place,
    });
  assert.equal(compare(before, before).status, 0);
  assert.equal(compare('--no-report', before, after).status, 1);
  assert.deepEqual(await readdir(place), []);
  const wrong = compare('--report', join(before, 'index.html'), before, after);
  assert.deepEqual([wrong.status, wrong.stdout], [3, '']);
  assert.match(wrong.stderr, /is there and is not a report of lookdrift/);
  const { status, stdout } = compare(before, after);
  assert.equal(status, 1);
  assert.match(stdout, /Report in lookdrift\.html\n$/);
  assert.deepEqual(await readdir(place), ['lookdrift.html']);
  assert.equal(compare(before, before).status, 0);
  assert.match(await readFile(join(place, 'lookdrift.html'), 'utf8'), /<h1>No differences<\/h1>/);
});

test('leaves nothing behind when it is stopped', {
  skip: process.platform === 'win32',
}, async (t) => {
  const place = await temporary(t);
  let asked = () => {};
  const first = new Promise<void>((resolve) => {
    asked = resolve;
  });
  const address = await site(t, ({ url, headers }, response) => {
    if (url === '/' && headers['user-agent']?.startsWith('Mozilla')) {
      asked();
      return;
    }
    response.statusCode = 404;
    response.end(page(''));
  });
  const args = ['src/cli.ts', 'take', ...quick, address, join(place, 'before')];
  const child = spawn(process.execPath, args, { stdio: 'ignore' });
  const ended = once(child, 'close');
  await Promise.race([first, ended]);
  assert.equal((await readdir(place)).length, 1);
  child.kill('SIGINT');
  const [status] = await ended;
  assert.equal(status, 130);
  assert.deepEqual(await readdir(place), []);
});

test('says how far it is on a terminal, and leaves nothing of that', async (t) => {
  const directory = await folder(t, { 'index.html': page('One') });
  let shown = '';
  const status = await run(['compare', ...quick, '--no-report', directory, directory], {
    out: { write: () => undefined },
    err: { isTTY: true, write: (text) => (shown += text) },
    environment: {},
    cleanup: new Set(),
  });
  assert.equal(status, 0, shown);
  const clear = '\r\u001b[K';
  assert.equal(shown, `${clear}looking for pages${clear}0 of 1 page${clear}`);
});

test('says what went wrong when nobody expected it, and not that there are differences', async (t) => {
  const directory = await folder(t, { 'index.html': page('Text') });
  let errors = '';
  const status = await run(['compare', ...quick, directory, directory], {
    out: { write: () => undefined },
    err: { write: (text) => (errors += text) },
    get environment(): Record<string, string> {
      return Object.defineProperty({}, 'LOOKDRIFT_CREDENTIALS', {
        get: () => {
          throw new Error('broken');
        },
      });
    },
    cleanup: new Set(),
  });
  assert.equal(status, 3);
  assert.match(errors, /^lookdrift: unexpected: Error: broken\n/);
});
