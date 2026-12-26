import assert from 'node:assert/strict';
import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseKeyring, readKeyring, redact } from '../src/credentials.ts';
import { parseCommand, toSettings, UsageError } from '../src/options.ts';
import { looks } from '../src/settings.ts';
import { useColour, where } from '../src/text.ts';
import { temporary } from './site.ts';

function compareOptions(...args: string[]) {
  const command = parseCommand(['compare', ...args, 'a', 'b']);
  assert.equal(command.kind, 'compare');
  return command.kind === 'compare' ? command.shared : assert.fail();
}

test('has every browser, three widths and both schemes when nothing is chosen', () => {
  const settings = toSettings(compareOptions().chosen, 0);
  assert.equal(looks(settings).length, 18);
});

test('reads every choice', () => {
  const shared = compareOptions(
    ...['--browsers', 'webkit, chromium', '--widths', '1440,390,390', '--schemes=dark'],
    ...['--page', '/a#b', '--page', '/c', '--exclude', '/x/*', '--max-pages', '7', '--jobs', '3'],
    ...['--hide', '.ad', '--show-notices', '--locale', 'nl-nl', '--base', 'docs', '-q'],
    ...['--ignore-robots', '--credentials', 'file', '--color', 'never'],
  );
  assert.deepEqual(shared, {
    chosen: {
      browsers: ['chromium', 'webkit'],
      widths: [390, 1440],
      schemes: ['dark'],
      locale: 'nl-NL',
      hide: ['.ad'],
      notices: true,
    },
    pages: ['/a', '/c'],
    exclude: ['/x/*'],
    most: 7,
    base: '/docs/',
    jobs: 3,
    ignoreRobots: true,
    credentials: 'file',
    quiet: true,
    colour: 'never',
  });
});

const wrong: [string[], RegExp][] = [
  [[], /command is missing/],
  [['--nope'], /Unknown option '--nope'/],
  [['compare'], /<before> is missing/],
  [['compare', 'a'], /<after> is missing/],
  [['compare', 'a', 'b', 'c'], /Unexpected argument 'c'/],
  [['compare', 'a', ''], /empty/],
  [['compare', '--nope', 'a', 'b'], /--nope/],
  [['compare', '--browsers', 'opera', 'a', 'b'], /chromium, firefox, webkit, not 'opera'/],
  [['compare', '--browsers', '', 'a', 'b'], /--browsers/],
  [['compare', '--widths', '100', 'a', 'b'], /from 200 to 4000/],
  [['compare', '--widths', '1e3', 'a', 'b'], /--widths/],
  [['compare', '--jobs', '0', 'a', 'b'], /--jobs/],
  [['compare', '--max-pages', '-1', 'a', 'b'], /max-pages/],
  [['compare', '--locale', 'x_y', 'a', 'b'], /--locale/],
  [['compare', '--base', '/a/../b', 'a', 'b'], /--base/],
  [['compare', '--page', 'about', 'a', 'b'], /starts with a slash/],
  [['compare', '--report', '', 'a', 'b'], /--report/],
  [['compare', '--report', 'x', '--no-report', 'a', 'b'], /do not go together/],
  [['compare', '--color', 'blue', 'a', 'b'], /always, never, auto/],
  [['setup', 'x'], /Unexpected argument 'x'/],
  [['take', '--json', 'a', 'b'], /--json/],
];

for (const [args, message] of wrong) {
  test(`refuses ${args.join(' ') || 'nothing'}`, () => {
    assert.throws(
      () => parseCommand(args),
      (error) => error instanceof UsageError && message.test(error.message),
    );
  });
}

test('gives help and the version in every valid call', () => {
  assert.deepEqual(parseCommand(['--help']), { kind: 'help', about: undefined });
  assert.deepEqual(parseCommand(['help', 'take']), { kind: 'help', about: 'take' });
  assert.deepEqual(parseCommand(['compare', 'a', '-h']), { kind: 'help', about: 'compare' });
  for (const args of [['--version'], ['setup', '--version'], ['take', '--version']]) {
    assert.deepEqual(parseCommand(args), { kind: 'version' });
  }
});

test('reads credentials by site', () => {
  const text = `{"https://a.test": {"user": "me", "password": "p:w", "cookies": {"s": "1"}},
    "http://localhost:3000/": {"cookies": {"t": "2"}}}`;
  const keyring = parseKeyring(text, 'file');
  assert.deepEqual([...keyring.keys()], ['https://a.test', 'http://localhost:3000']);
  const user = { name: 'me', password: 'p:w' };
  assert.deepEqual(keyring.get('https://a.test'), { user, cookies: { s: '1' } });
});

test('never quotes credentials that it cannot read', () => {
  const texts = [
    'hunter2',
    '["hunter2"]',
    '{"hunter2": {}}',
    '{"https://me:hunter2@a.test": {}}',
    '{"https://a.test": "hunter2"}',
    '{"https://a.test": {"user": "hunter2"}}',
    '{"https://a.test": {"hunter2": 1}}',
    '{"https://a.test": {"cookies": ["hunter2"]}}',
    '{"https://a.test": {"cookies": {"a": "hunter2;"}}}',
    '{"https://a.test": {"cookies": {"hunter2 ": "a"}}}',
  ];
  for (const text of texts) {
    assert.throws(
      () => parseKeyring(text, 'file'),
      (error) => error instanceof UsageError && !error.message.includes('hunter2'),
      text,
    );
  }
});

test('takes credentials from a file of its owner only', async (t) => {
  const file = join(await temporary(t), 'credentials.json');
  await writeFile(file, '{"https://a.test": {}}', { mode: 0o600 });
  assert.equal((await readKeyring(file, {})).size, 1);
  if (process.platform !== 'win32') {
    await chmod(file, 0o640);
    await assert.rejects(readKeyring(file, {}), /can be read by others/);
  }
  await assert.rejects(readKeyring(`${file}.no`, {}), /cannot be read/);
  const environment = { LOOKDRIFT_CREDENTIALS: '{"https://a.test": {}}' };
  assert.equal((await readKeyring(undefined, environment)).size, 1);
  assert.equal((await readKeyring(undefined, {})).size, 0);
});

test('takes secrets out of a text', () => {
  const credentials = { user: { name: 'me', password: 'pw' }, cookies: { s: 'abc' } };
  assert.equal(redact('pw and abc and me', credentials), '*** and *** and me');
  assert.equal(redact('pw', undefined), 'pw');
});

test('uses colour for people only', () => {
  assert.equal(useColour('auto', true, {}), true);
  assert.equal(useColour('auto', true, { NO_COLOR: '1' }), false);
  assert.equal(useColour('auto', true, { NO_COLOR: '' }), true);
  assert.equal(useColour('auto', true, { TERM: 'dumb' }), false);
  assert.equal(useColour('auto', false, {}), false);
  assert.equal(useColour('always', false, { NO_COLOR: '1' }), true);
});

test('says where a change was seen', () => {
  const settings = toSettings({}, 0);
  const all = looks(settings);
  assert.equal(where(all, settings), 'in every browser and width');
  const phone = all.filter(({ width, scheme }) => width === 390 && scheme === 'dark');
  assert.equal(where(phone, settings), 'chromium, firefox, webkit / 390 / dark');
});
