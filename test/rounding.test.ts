import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folder, lookdrift, page, results } from './site.ts';

const style = `body { font: 16px/25.6px sans-serif; } p { margin: 10.3px; border: 1px solid #888; }
i { display: block; height: 40.5px; background: linear-gradient(100deg, #246, #8ac); }`;
const banner = '<div class="banner" style="height: 50.4px; background: #fd0">Sale</div>';

const words = 'apple birch cedar daisy elder ferns grape hazel irons junes karma lilac'.split(' ');

function body(change: (word: string) => string = (word) => `<p>${word}</p>`): string {
  return words.map((word) => `${change(word)}<i></i>`).join('');
}

async function differences(before: string, after: string, t: Parameters<typeof folder>[0]) {
  const one = await folder(t, { 'index.html': page(before, style) });
  const other = await folder(t, { 'index.html': page(after, style) });
  const looks = ['--widths', '390', '--schemes', 'light'];
  const { out } = await lookdrift(['compare', '--json', ...looks, one, other]);
  return results(out).map(({ browser, changes }) => {
    const found = Array.isArray(changes) ? changes : [];
    return { browser, found: found.map(({ kind, element }) => `${kind} ${element}`) };
  });
}

test('shows a banner alone, also when what follows moves by part of a pixel', async (t) => {
  for (const { browser, found } of await differences(body(), banner + body(), t)) {
    assert.deepEqual(found, ['added div.banner'], `${browser}`);
  }
});

const changes: Record<string, [string, RegExp]> = {
  'another word': ['<p>hazef</p>', /p$/],
  'a comma': ['<p>hazel,</p>', /p$/],
  'another colour': ['<p style="color: #080808">hazel</p>', /p$/],
  'a missing line': ['<p style="border-color: transparent">hazel</p>', /p$/],
  'a pixel of room': ['<p style="margin-top: 11.3px">hazel</p>', /./],
};

for (const [name, [text, element]] of Object.entries(changes)) {
  test(`still finds ${name} below a banner that moves it by part of a pixel`, async (t) => {
    const after = banner + body((word) => (word === 'hazel' ? text : `<p>${word}</p>`));
    for (const { browser, found } of await differences(body(), after, t)) {
      assert.ok(found.includes('added div.banner'), `${browser} ${found}`);
      assert.ok(found.length > 1 && found.length < 5, `${browser} ${found}`);
      assert.match(found.at(-1) ?? '', element);
    }
  });
}
