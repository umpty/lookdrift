import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folder, lookdrift, page, paragraphs, results } from './site.ts';

const looks = ['--widths', '560', '--schemes', 'light'];
const style = `aside { float: left; width: 200px; height: 300px; overflow: auto; background: #eee }
main { height: 1500px; margin-left: 220px } iframe { width: 300px; height: 200px; border: 0 }
pre { width: 200px; overflow-x: auto }`;

test('looks at what scrolls inside a page', async (t) => {
  const frame = (end: string) => page(`${paragraphs(20)}<p id="end">${end}</p>`);
  const make = (login: string, end: string) =>
    folder(t, {
      'index.html': page(
        `<aside class="side">${paragraphs(25)}<a class="login">${login}</a>${paragraphs(3)}</aside>
         <main>Text<br><iframe class="news" src="/frame.html"></iframe></main>`,
        style,
      ),
      'frame.html': frame(end),
    });
  const args = ['compare', '--json', ...looks, '--page', '/'];
  const plain = await make('Log in', 'One');
  const same = await lookdrift([...args, plain, plain]);
  assert.deepEqual([same.status, same.err], [0, '']);
  const link = await lookdrift([...args, plain, await make('Sign up', 'One')]);
  const line = await lookdrift([...args, plain, await make('Log in', 'Two')]);
  assert.equal(results(link.out).length, 3);
  for (const result of results(link.out)) {
    assert.match(JSON.stringify(result['changes']), /a\.login/, `${result['browser']}`);
  }
  for (const result of results(line.out)) {
    assert.match(JSON.stringify(result['changes']), /iframe\.news/, `${result['browser']}`);
  }
});

test('looks at what scrolls inside a closed part of a page', async (t) => {
  const make = (end: string) => {
    const inner = `<div class="list" style="height: 90px; overflow: auto">${paragraphs(9)}<p>${end}</p></div>`;
    const script = `document.querySelector('x-list').attachShadow({ mode: 'closed' }).innerHTML =
      ${JSON.stringify(inner).replaceAll('</', '<\\/')};`;
    return folder(t, { 'index.html': page(`<x-list></x-list><script>${script}</script>`) });
  };
  const { out } = await lookdrift(['compare', ...looks, await make('One'), await make('Two')]);
  assert.match(out, /^changed {2}p\n {2}\/\n {2}in every browser/m);
});

test('names what it does not look at inside a page', async (t) => {
  const wide = `<pre class="code">${'word '.repeat(80)}</pre>`;
  const endless = `<div class="log" style="height: 40px; overflow: auto">${paragraphs(2000)}</div>`;
  const directory = await folder(t, { 'index.html': page(wide + endless, style) });
  const { status, err } = await lookdrift(['compare', ...looks, directory, directory]);
  assert.equal(status, 0, err);
  assert.match(err, /pre\.code reaches further to the side.*: \/\n/);
  assert.match(err, /div\.log scrolls.*: \/\n/);
});
