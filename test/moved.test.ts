import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { folder, lookdrift, page, paragraphs, results, site, warmUp } from './site.ts';

const looks = ['--widths', '390', '--schemes', 'light'];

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

const price = (mode: string, text: string) => `<shop-${mode}></shop-${mode}><script>
customElements.define('shop-${mode}', class extends HTMLElement { constructor() { super();
  this.attachShadow({ mode: '${mode}' }).innerHTML =
    '<style>b { display: block }</style><b class="${mode}">${text}</b>'; } });</script>`;
const box = (name: string, style: string, text = 'A few words here') =>
  `<div class="${name}" style="padding: 8px; ${style}">${text}</div>`;
const section = (colour: string) =>
  `<section class="back" style="padding: 8px; background: ${colour}"><p>One</p><p>Two</p></section>`;
const icon = (colour: string) =>
  `<style>.icon::before { content: ''; display: inline-block; width: 10px; height: 10px;
    background: ${colour} }</style><p class="icon">Text</p>`;
const drawn = (colour: string) =>
  `<canvas id="art" width="60" height="30"></canvas><script>{ const pen = art.getContext('2d');
    pen.fillStyle = '${colour}'; pen.fillRect(5, 5, 20, 20); }</script>`;
const framed = (text: string) =>
  `<iframe class="frame" height="60" srcdoc="<p>${text}</p>"></iframe>`;
const border = 'height: 60px; box-sizing: border-box; border: ';

/** Changes that are easily taken for another rounding, by the element that they are in. */
const changes: Record<string, [string, string]> = {
  'b.open': [price('open', '12.50'), price('open', '12.60')],
  'b.closed': [price('closed', '12.50'), price('closed', '12.60')],
  'section.back': [section('#e8eef0'), section('#f8feff')],
  'div.colour': [box('colour', 'color: #222'), box('colour', 'color: #323232')],
  'div.order': [box('order', '', 'ill'), box('order', '', 'lil')],
  'div.border': [
    box('border', `${border}1px solid #888`),
    box('border', `${border}2px solid #888; padding: 7px`),
  ],
  'p.icon': [icon('#c33'), icon('#cc4040')],
  'canvas#art': [drawn('#336'), drawn('#338')],
  'iframe.frame': [framed('ill'), framed('lil')],
};
const [old, now] = [0, 1].map((side) =>
  Object.values(changes)
    .map((pair) => pair[side] + paragraphs(1))
    .join(''),
);

/** The names of what changed in each browser. */
async function changed(before: string, after: string): Promise<string[][]> {
  const { out, err } = await lookdrift(['compare', '--json', ...looks, before, after]);
  const all = results(out);
  assert.equal(all.length, 3, err);
  return all.map(({ changes: found }) =>
    Array.isArray(found) ? found.map(({ kind, element }) => `${kind} ${element}`).sort() : [],
  );
}

const expected = Object.keys(changes).map((name) => `changed ${name}`);

test('finds small changes on a page that moves, and nothing else', async (t) => {
  const before = await moving(t, old ?? '');
  await warmUp(before);
  for (const found of await changed(before, await moving(t, now ?? '', 40))) {
    assert.deepEqual(found, [...expected].sort());
  }
  for (const found of await changed(before, await moving(t, old ?? '', 40))) {
    assert.deepEqual(found, []);
  }
});

test('finds small changes below a banner that moves them by part of a pixel, and nothing else', async (t) => {
  const make = (body = '', top = '') => folder(t, { 'index.html': page(top + body) });
  const banner = '<div class="banner" style="height: 50.4px; background: #fd0">Sale</div>';
  const before = await make(old);
  for (const found of await changed(before, await make(now, banner))) {
    assert.deepEqual(found, ['added div.banner', ...expected].sort());
  }
  for (const found of await changed(before, await make(old, banner))) {
    assert.deepEqual(found, ['added div.banner']);
  }
});
