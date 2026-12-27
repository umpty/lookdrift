import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { folder, lookdrift, page, results } from './site.ts';

const style = `body { font: 16px/25.6px sans-serif; } p { margin: 10.3px; border: 1px solid #888; }
i { display: block; height: 40.5px; background: linear-gradient(100deg, #246, #8ac); }`;
const banner = '<div class="banner" style="height: 50.4px; background: #fd0">Sale</div>';

const words = 'apple birch cedar daisy elder ferns grape hazel irons junes karma lilac'.split(' ');

function body(change: (word: string) => string = (word) => `<p>${word}</p>`): string {
  return words.map((word) => `${change(word)}<i></i>`).join('');
}

interface Site {
  readonly body: string;
  readonly picture?: string;
}

function drawing(colour: string): string {
  const shape = `<circle cx="10" cy="10" r="6" fill="${colour}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20">${shape}</svg>`;
}

async function differences(before: Site, after: Site, t: TestContext) {
  const [one, other] = [before, after].map(({ body: text, picture = '' }) =>
    folder(t, { 'index.html': page(text, style), 'a.svg': picture }),
  );
  const looks = ['--widths', '390', '--schemes', 'light'];
  const sides = [(await one) ?? '', (await other) ?? ''];
  const { out, err } = await lookdrift(['compare', '--json', ...looks, ...sides]);
  const all = results(out);
  assert.equal(all.length, 3, err);
  return all.map(({ browser, changes: seen }) => {
    const found = Array.isArray(seen) ? seen : [];
    return { browser, found: found.map(({ kind, element }) => `${kind} ${element}`) };
  });
}

test('shows a banner alone, also when what follows moves by part of a pixel', async (t) => {
  for (const { browser, found } of await differences(
    { body: body() },
    { body: banner + body() },
    t,
  )) {
    assert.deepEqual(found, ['added div.banner'], `${browser}`);
  }
});

test('shows a banner alone on a page with a menu that waits beside the window', async (t) => {
  const menu =
    '<nav style="position: fixed; left: -200px; top: 0; bottom: 0; width: 200px">Menu</nav>';
  const [before, after] = [{ body: menu + body() }, { body: menu + banner + body() }];
  for (const { browser, found } of await differences(before, after, t)) {
    assert.deepEqual(found, ['added div.banner'], `${browser}`);
  }
});

/** One change for each of these words, and a part of what has to be said about it. */
const changes: Record<string, [string, string]> = {
  birch: ['<p class="birch">bircn</p>', 'p.birch'],
  daisy: ['<p class="daisy">daisy,</p>', 'p.daisy'],
  ferns: ['<p class="ferns" style="color: #080808">ferns</p>', 'p.ferns'],
  hazel: ['<p class="hazel" style="border-color: transparent">hazel</p>', 'p.hazel'],
  // Which of the elements around it gets the name depends on where the rows are rounded.
  junes: ['<p class="junes" style="margin-top: 12.3px">junes</p>', ''],
};

test('still finds small changes below a banner that moves them by part of a pixel', async (t) => {
  const plain = (word: string) => `<p class="${word}">${word}</p>`;
  const before = { body: body(plain) };
  const after = { body: banner + body((word) => changes[word]?.[0] ?? plain(word)) };
  for (const { browser, found } of await differences(before, after, t)) {
    for (const what of ['added div.banner', ...Object.values(changes).map(([, name]) => name)]) {
      assert.ok(
        found.some((one) => one.includes(what)),
        `${browser}: ${what} in ${found}`,
      );
    }
    assert.ok(found.length > 5 && found.length < 10, `${browser} ${found}`);
  }
});

test('still finds another picture at the same address below a banner', async (t) => {
  const text = '<img src="/a.svg" alt="" width="20" height="20">';
  const before = { body: text + body(), picture: drawing('#4a7') };
  const after = { body: banner + text + body(), picture: drawing('#7a4') };
  for (const { browser, found } of await differences(before, after, t)) {
    assert.ok(
      found.some((one) => one.startsWith('changed')),
      `${browser} ${found}`,
    );
  }
});

const shop = `body { font: 16px/1.6 serif; } header { display: flex; gap: 24px; padding: 16px 24px; }
header b { margin-right: auto; font-size: 20px; } main { padding: 24px; display: grid; gap: 16px; }
.login { border: 1px solid; padding: 4px 14px; } .cards { display: grid; gap: 16px;
grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); } .card { border: 1px solid #888; padding: 16px; }
.card i { display: block; height: 90px; background: linear-gradient(120deg, #2a6f97, #61a5c2); }
.price { color: #2a6f97; font-weight: 700; } .sale { background: #ffd166; padding: 12px 24px; }`;

test('names what changed in a page with cards', async (t) => {
  const cards = [1, 2, 3, 4, 5, 6].map((at) => {
    const price = `<span class="price">${8 + at}.50</span>`;
    return `<div class="card"><i></i><h3>Title ${at}</h3><p>By an author</p>${price}</div>`;
  });
  const bar = '<header><b>Harbour Books</b><a>Fiction</a><a class="login">Log in</a></header>';
  const text = `${bar}<main><h1>New</h1><div class="cards">${cards.join('')}</div></main>`;
  const sale = '<div class="sale">Winter sale</div>';
  const changed = `${shop} .login { border-radius: 20px } .price { color: #2c7da0 }`;
  const before = await folder(t, { 'index.html': page(text, shop) });
  const after = await folder(t, { 'index.html': page(sale + text, changed) });
  const looks = ['--browsers', 'chromium', '--schemes', 'light'];
  const { out } = await lookdrift(['compare', ...looks, before, after]);
  const names = [...out.matchAll(/^(\S+) {2}(.+)$/gm)].map(([line]) => line);
  const expected = ['added  div.sale', 'changed  header a.login', 'changed  main span.price'];
  // How far the letters of a price reach depends on the fonts of the machine.
  const others = names.filter((name) => name !== 'changed  main div.card');
  assert.deepEqual(others.sort(), expected);
});

test('finds lines that went down a little beside something taller', async (t) => {
  const lines = words.slice(0, 4).map((word) => `<li>${word}</li>`);
  const columns = 'display: grid; grid-template-columns: 1fr 1fr';
  const text = (room: string) => ({
    body: `<div style="${columns}"><div style="height: 900px"></div>
      <ul style="margin: 0; padding: ${room} 0 0">${lines.join('')}</ul></div>`,
  });
  for (const room of ['1px', '0.6px']) {
    for (const { browser, found } of await differences(text('0'), text(room), t)) {
      assert.ok(found.length > 0, `${browser} ${room}`);
    }
  }
});
