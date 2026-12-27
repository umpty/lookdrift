import assert from 'node:assert/strict';
import type { RequestListener } from 'node:http';
import { test } from 'node:test';
import { folder, lookdrift, page, paragraphs, quick, results, site, warmUp } from './site.ts';

const looks = ['--widths', '390', '--schemes', 'light'];

test('finds a pixel of room in a frame, whatever part of a pixel it moves by', async (t) => {
  const inside = (room: number) =>
    `<iframe class="news" height="60" srcdoc="<style>p { padding-top: ${room}px }</style><p>Text"></iframe>`;
  const make = (room: number, height = 0) => {
    const banner = `<div class="banner" style="height: ${height}px; background: #fd0"></div>`;
    const style = 'body { padding-top: 10.3px }';
    const body = `${paragraphs(2)}${inside(room)}${paragraphs(2)}`;
    return folder(t, { 'index.html': page((height > 0 ? banner : '') + body, style) });
  };
  const before = await make(4);
  await warmUp(before);
  for (const height of [50.2, 50.4, 50.6, 50.8]) {
    const args = ['compare', '--json', ...looks, before, await make(5, height)];
    for (const { browser, changes: found } of results((await lookdrift(args)).out)) {
      assert.ok(Array.isArray(found));
      const names = found.map(({ element }) => `${element}`);
      assert.ok(names.includes('iframe.news'), `${browser} ${height} ${names}`);
    }
  }
});

const fixed: Record<string, string> = {
  'placed from the top of the page': 'position: absolute',
  'fixed to the window': 'position: fixed',
};

for (const [name, style] of Object.entries(fixed)) {
  test(`finds a dot ${name} below a banner`, async (t) => {
    const text = `${paragraphs(4)}<p>${'words that go on '.repeat(40)}</p>`;
    const banner = '<div class="banner" style="height: 50.4px; background: #fd0"></div>';
    const dot = `<style>html::after { content: ''; ${style}; left: 9px; top: 200px; width: 2px;
      height: 2px; background: #888 }</style>`;
    const plain = await folder(t, { 'index.html': page(text) });
    const marks = [dot, dot.replace('html::after', '#dot').replace("content: '';", '')];
    for (const mark of marks) {
      const body = `${banner}${text}${mark}<div id="dot"></div>`;
      const after = await folder(t, { 'index.html': page(body) });
      const all = results((await lookdrift(['compare', '--json', ...looks, plain, after])).out);
      for (const { browser, changes: found } of all) {
        assert.ok(Array.isArray(found));
        const isTold = found.some(
          ({ after: { x, y, width, height } }) =>
            x <= 9 && y <= 200 && x + width >= 11 && y + height >= 202,
        );
        assert.ok(isTold, `${browser} ${mark}`);
      }
    }
  });
}

test('reports a steady thing beside a restless one', async (t) => {
  const start = (colour: string) => {
    let visits = 0;
    const listener: RequestListener = (_, response) => {
      const text = `${10 + ((++visits * 7) % 13)}:${10 + ((visits * 17) % 49)}:${10 + ((visits * 29) % 49)}`;
      const light = `<i class="light" style="width: 12px; height: 12px; background: ${colour}"></i>`;
      const row = 'display: flex; align-items: center; gap: 2px; font: 24px monospace';
      response.setHeader('content-type', 'text/html');
      response.end(
        page(`<div style="${row}">${light}<b class="clock">${text}</b></div>${paragraphs(3)}`),
      );
    };
    return site(t, listener);
  };
  const [before, after] = [await start('#0a0'), await start('#c00')];
  const { status, out, err } = await lookdrift(['compare', ...looks, before, after]);
  assert.equal(status, 1, err);
  assert.match(out, /^changed {2}i\.light$/m);
  assert.equal((await lookdrift(['compare', ...looks, before, await start('#0a0')])).status, 0);
});

test('lists a banner and a small change, and not what moved on a short page', async (t) => {
  const make = (banner: string, word: string) =>
    folder(t, {
      'index.html': page(`${banner}<h1>Title</h1>${paragraphs(5)}<p class="end">${word}</p>`),
    });
  const banner = '<div class="banner" style="height: 40px; background: #fd0">Sale</div>';
  const args = ['compare', '--json', ...quick, await make('', 'One'), await make(banner, 'Two')];
  const [result] = results((await lookdrift(args)).out);
  const found = Array.isArray(result?.['changes']) ? result['changes'] : [];
  const names = found.map(({ kind, element }) => `${kind} ${element}`);
  assert.deepEqual(names.sort(), ['added div.banner', 'changed p.end']);
});

test('tells one pixel of room in a header as one difference', async (t) => {
  const make = (room: string) =>
    folder(t, {
      'index.html': page(
        `<header style="padding: ${room} 0 4px; background: #eee">Shop</header>${paragraphs(5)}`,
      ),
    });
  const args = ['compare', '--json', ...quick, await make('4px'), await make('5px')];
  const [result] = results((await lookdrift(args)).out);
  assert.equal(Array.isArray(result?.['changes']) && result['changes'].length, 1);
});
