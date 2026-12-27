import assert from 'node:assert/strict';
import type { RequestListener } from 'node:http';
import { type TestContext, test } from 'node:test';
import { folder, lookdrift, page, paragraphs, quick, results, site } from './site.ts';

const looks = ['--widths', '800', '--schemes', 'light'];

/** A page with an advertisement of another height at each visit above everything else. */
function moving(t: TestContext, body: string, first = 0): Promise<string> {
  let visits = first;
  return site(t, (_, response) => {
    const height = 80 + ((++visits * 37) % 90) + 0.4 * (visits % 3);
    const advert = `<div class="advert" style="height: ${height}px; background: #fd0">Buy ${1000 + ((visits * 7919) % 9000)}</div>`;
    response.setHeader('content-type', 'text/html');
    response.end(page(advert + paragraphs(3) + body + paragraphs(4)));
  });
}

const price = (text: string) => `<shop-price></shop-price><script>
customElements.define('shop-price', class extends HTMLElement { constructor() { super();
  this.attachShadow({ mode: 'open' }).innerHTML = '<style>b { display: block }</style><b>${text}</b>'; } });</script>`;
const closed = (text: string) => price(text).replace("'open'", "'closed'");
const box = (style: string, text = 'A few words here') =>
  `<div class="box" style="padding: 8px; ${style}">${text}</div>`;
const section = (colour: string) =>
  `<section style="padding: 8px; background: ${colour}"><p>One</p><p>Two</p></section>`;
const icon = (colour: string) =>
  `<style>.icon::before { content: ''; display: inline-block; width: 10px; height: 10px;
    background: ${colour} }</style><p class="icon">Text</p>`;
const drawn = (colour: string) =>
  `<canvas id="art" width="60" height="30"></canvas><script>{ const pen = art.getContext('2d');
    pen.fillStyle = '${colour}'; pen.fillRect(5, 5, 20, 20); }</script>`;
const framed = (text: string) => `<iframe height="60" srcdoc="<p>${text}</p>"></iframe>`;

const changes: Record<string, [string, string]> = {
  'a price in a web component': [price('12.50'), price('12.60')],
  'a price in a closed web component': [closed('12.50'), closed('12.60')],
  'another background': [section('#e8eef0'), section('#f8feff')],
  'another colour of a text': [box('color: #222'), box('color: #323232')],
  'letters in another order': [box('', 'ill'), box('', 'lil')],
  'a thicker border': [
    box('border: 1px solid #888; height: 60px; box-sizing: border-box'),
    box('border: 2px solid #888; height: 60px; box-sizing: border-box; padding: 7px'),
  ],
  'an icon of ::before': [icon('#c33'), icon('#cc4040')],
  'a drawing': [drawn('#336'), drawn('#338')],
  'a word in a frame': [framed('ill'), framed('lil')],
};

for (const [name, [old, now]] of Object.entries(changes)) {
  test(`finds ${name} on a page that moves`, async (t) => {
    const [before, after] = [await moving(t, old), await moving(t, now, 40)];
    const { out, err } = await lookdrift(['compare', '--json', ...looks, before, after]);
    const all = results(out);
    assert.equal(all.length, 3, err);
    for (const { browser, changes: found } of all) {
      assert.ok(Array.isArray(found));
      assert.ok(
        found.some(({ element }) => element !== 'div.advert'),
        `${browser}`,
      );
    }
  });

  test(`finds ${name} below a banner that moves it by part of a pixel`, async (t) => {
    const make = (body: string, top = '') =>
      folder(t, { 'index.html': page(top + paragraphs(3) + body + paragraphs(4)) });
    const banner = '<div class="banner" style="height: 50.4px; background: #fd0">Sale</div>';
    const args = ['compare', '--json', ...looks, await make(old)];
    const names = async (body: string) => {
      const all = results((await lookdrift([...args, await make(body, banner)])).out);
      assert.equal(all.length, 3);
      return all.map(({ changes: found }) =>
        Array.isArray(found) ? found.map(({ kind, element }) => `${kind} ${element}`) : [],
      );
    };
    assert.deepEqual(await names(old), Array(3).fill(['added div.banner']));
    for (const found of await names(now)) {
      assert.ok(found.length > 1 && found.includes('added div.banner'), found.join());
    }
  });
}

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

test('finds no difference in a page that moves', async (t) => {
  const body = Object.values(changes)
    .map(([one]) => one)
    .filter((one) => !one.includes("'closed'"))
    .join('');
  const [before, after] = [await moving(t, body), await moving(t, body, 40)];
  const { status, out, err } = await lookdrift(['compare', ...looks, before, after]);
  assert.equal(status, 0, out + err);
});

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
