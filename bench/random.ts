import { appendFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Browsers } from '../src/browsers.ts';
import { comparePage, type Outcome } from '../src/comparison.ts';
import { toSettings } from '../src/options.ts';
import { everything } from '../src/robots.ts';
import { browserNames, type Look } from '../src/settings.ts';
import { LiveSide } from '../src/side.ts';
import { Veil } from '../src/veil.ts';

/** Makes the same numbers for the same seed. */
class Chance {
  #state: number;

  constructor(seed: number) {
    this.#state = seed;
  }

  below(most: number): number {
    this.#state = (Math.imul(this.#state, 1103515245) + 12345) >>> 0;
    return (this.#state >>> 16) % most;
  }

  /** A length with parts of a pixel. */
  length(least: number, most: number): string {
    return (least + this.below((most - least) * 100) / 100).toFixed(2);
  }

  one<T>(list: readonly [T, ...T[]]): T {
    return list[this.below(list.length)] ?? list[0];
  }
}

type Block = (chance: Chance, at: number) => readonly [string, string];

const words = 'ill lil wall small letter title table river paper amber stone flower'.split(' ');
const text = (chance: Chance, count: number) =>
  Array.from({ length: count }, () => words[chance.below(words.length)]).join(' ');
const other = (chance: Chance, value: string) => {
  const swapped = chance.one(['1', '7', 'O', 'l', '.', ',']);
  const at = chance.below(value.length);
  return `${value.slice(0, at)}${swapped}${value.slice(at + 1)}`;
};
const grey = (value: number) => `rgb(${value}, ${value}, ${value})`;

/** Styles in two versions, of which the second is a little different. */
function styles(chance: Chance): readonly [string, string] {
  const shade = 20 + chance.below(200);
  const step = shade > 120 ? -4 - chance.below(20) : 4 + chance.below(20);
  const side = chance.one(['top', 'left', 'bottom']);
  return chance.one<readonly [string, string]>([
    [`color: ${grey(shade)}`, `color: ${grey(shade + step)}`],
    [`background: ${grey(shade)}`, `background: ${grey(shade + step)}`],
    [`border-${side}: 1px solid #888`, `border-${side}: 2px solid #888`],
    ['border: 1px solid #888', 'border: 1px solid #898'],
    ['padding-top: 4px', 'padding-top: 5px'],
    ['border: 1px solid; border-radius: 4px', 'border: 1px solid; border-radius: 9px'],
    ['letter-spacing: 0', 'letter-spacing: 0.3px'],
    ['font-weight: 400', 'font-weight: 700'],
  ]);
}

const component = (at: number, mode: string, inner: string) => `<x-part-${at}></x-part-${at}>
<script>customElements.define('x-part-${at}', class extends HTMLElement { constructor() { super();
this.attachShadow({ mode: '${mode}' }).innerHTML = ${JSON.stringify(inner).replaceAll('</', '<\\/')}; } });</script>`;

const inside = (chance: Chance): readonly [string, string] => {
  const value = text(chance, 3);
  const [one, two] = styles(chance);
  const wrap = (words: string, style: string) =>
    `<style>b { display: block; ${style} }</style><b>${words}</b>`;
  return chance.below(2) === 0
    ? [wrap(value, one), wrap(value, two)]
    : [wrap(value, one), wrap(other(chance, value), one)];
};

const blocks: Record<string, Block> = {
  text: (chance, at) => {
    const value = text(chance, 12);
    const make = (words: string) => `<p id="t${at}">${words}</p>`;
    return [make(value), make(other(chance, value))];
  },
  style: (chance, at) => {
    const value = text(chance, 6);
    const make = (style: string) => `<div class="s${at}" style="${style}">${value}</div>`;
    const [one, two] = styles(chance);
    return [make(one), make(two)];
  },
  section: (chance) => {
    const paragraphs = `<p>${text(chance, 5)}</p><p>${text(chance, 8)}</p>`;
    const [one, two] = styles(chance);
    const make = (style: string) => `<section style="${style}">${paragraphs}</section>`;
    return [make(one), make(two)];
  },
  'open component': (chance, at) => {
    const [one, two] = inside(chance);
    return [component(at, 'open', one), component(at, 'open', two)];
  },
  'closed component': (chance, at) => {
    const [one, two] = inside(chance);
    return [component(at, 'closed', one), component(at, 'closed', two)];
  },
  frame: (chance, at) => {
    const make = (inner: string) => {
      const source = `<!doctype html>${inner}`.replaceAll('"', '&quot;');
      return `<iframe class="f${at}" height="60" srcdoc="${source}"></iframe>`;
    };
    const [one, two] = inside(chance);
    return [make(one), make(two)];
  },
  before: (chance, at) => {
    const [one, two] = styles(chance);
    const place = chance.one(['before', 'after']);
    const make = (style: string) =>
      `<style>.i${at}::${place} { content: '*'; display: inline-block; width: 14px; ${style} }</style><p class="i${at}">${text(new Chance(at), 3)}</p>`;
    return [make(one), make(two)];
  },
  drawing: (chance, at) => {
    const shade = chance.below(200);
    const make = (value: number, left: number) =>
      `<canvas id="c${at}" width="90" height="30"></canvas><script>{ const pen = c${at}.getContext('2d');
pen.fillStyle = '${grey(value)}'; pen.fillRect(${left}, 5, 20, 20); }</script>`;
    return chance.below(2) === 0
      ? [make(shade, 5), make(shade + 6, 5)]
      : [make(shade, 5), make(shade, 6)];
  },
  area: (chance, at) => {
    const rows = Array.from({ length: 12 }, () => `<li>${text(chance, 2)}</li>`);
    const make = (all: readonly string[]) =>
      `<ul class="a${at}" style="height: 90px; overflow: auto">${all.join('')}</ul>`;
    const row = 6 + chance.below(6);
    return [
      make(rows),
      make(rows.with(row, `<li>${other(chance, rows[row]?.slice(4, -5) ?? 'x')}</li>`)),
    ];
  },
};
const kinds = Object.keys(blocks);
const moves = ['banner', 'advert'] as const;

interface Pages {
  readonly before: (visit: number) => string;
  readonly same: (visit: number) => string;
  readonly after: (visit: number) => string;
  /** The two pages without anything that moves. */
  readonly still: readonly [string, string];
}

function make(seed: number, kind: string, move: (typeof moves)[number]): Pages {
  const chance = new Chance(seed);
  const filling = Array.from({ length: 3 + chance.below(6) }, (_, at) => {
    const block = blocks[kinds[chance.below(kinds.length)] ?? 'text'];
    return block?.(chance, at)[0] ?? '';
  });
  const [one, two] = blocks[kind]?.(chance, 99) ?? ['', ''];
  const at = chance.below(filling.length + 1);
  const style = `body { margin: 0 ${chance.length(0, 20)}px; font: 16px/${chance.length(18, 28)}px sans-serif }
p, ul, div, section { margin: ${chance.length(0, 14)}px 0 } canvas { display: block }`;
  const page = (body: string, top = '') =>
    `<!doctype html><meta charset="utf-8"><title>Random</title><style>${style}</style>${top}${body}`;
  const [old, now] = [one, two].map((block) => filling.toSpliced(at, 0, block).join('\n'));
  const height = chance.length(20, 200);
  const top = (visit: number, isAfter: boolean) => {
    const own = move === 'banner' ? height : new Chance(seed + visit * 7919).length(20, 200);
    const name = move === 'banner' ? 'banner' : 'advert';
    const isThere = move === 'advert' || isAfter;
    // An advertisement has the same word and another number each time.
    const words = move === 'banner' ? '' : `Buy ${1000 + ((visit * 7919 + seed) % 9000)}`;
    return isThere
      ? `<div class="${name}" style="margin: 0; height: ${own}px; background: #fd0">${words}</div>`
      : '';
  };
  return {
    before: (visit) => page(old ?? '', top(visit, false)),
    same: (visit) => page(old ?? '', top(visit + 100, true)),
    after: (visit) => page(now ?? '', top(visit + 200, true)),
    still: [page(old ?? ''), page(now ?? '')],
  };
}

const [part = '1', rounds = '100', out = 'random.jsonl'] = process.argv.slice(2);
const settings = toSettings({ widths: [390, 820, 1440] }, Date.UTC(2026, 0, 1));
const browsers = new Browsers();
const kindOf = { credentials: undefined, isFolder: false, hasOtherNames: false };

async function serve(
  content: (visit: number) => string,
): Promise<{ side: LiveSide; close: () => void }> {
  let visits = 0;
  const server = createServer(({ url }, response) => {
    const isPage = url === '/';
    response.writeHead(isPage ? 200 : 404, { 'content-type': 'text/html' });
    response.end(isPage ? content(visits++) : '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const bound = server.address();
  const site = new URL(`http://127.0.0.1:${bound && typeof bound === 'object' ? bound.port : 0}/`);
  const place = { browsers, settings, site, robots: everything, veil: new Veil(), ...kindOf };
  return { side: new LiveSide(place), close: () => server.close() };
}

async function compared(
  one: (visit: number) => string,
  two: (visit: number) => string,
  look: Look,
): Promise<{ readonly outcome: Outcome; readonly isEqual: boolean }> {
  const [before, after] = [await serve(one), await serve(two)];
  const visits = [await before.side.visit('/', look), await after.side.visit('/', look)] as const;
  const outcome = await comparePage(before.side, after.side, '/', look, visits);
  before.close();
  after.close();
  const [a, b] = visits;
  const isEqual = a.kind === 'taken' && b.kind === 'taken' && a.taken.file.equals(b.taken.file);
  return { outcome, isEqual };
}

/** The changes that are not about what was put above the page. */
function beside(outcome: Outcome): string[] {
  const changes = outcome.kind === 'compared' ? outcome.changes : [];
  return changes
    .filter(({ element }) => !/^div\.(banner|advert)$/.test(element))
    .map(({ kind, element }) => `${kind} ${element}`);
}

const first = (Number(part) - 1) * Number(rounds);
for (let seed = first; seed < first + Number(rounds); seed++) {
  const kind = kinds[seed % kinds.length] ?? 'text';
  const move = moves[Math.floor(seed / kinds.length) % moves.length] ?? 'banner';
  const chance = new Chance(seed * 31 + 7);
  const look = {
    browser: chance.one(browserNames),
    width: chance.one([390, 820, 1440]),
    scheme: 'light',
  } as const;
  const pages = make(seed, kind, move);
  const [old, now] = pages.still;
  const still = await compared(
    () => old,
    () => now,
    look,
  );
  const changed = await compared(pages.before, pages.after, look);
  const same = await compared(pages.before, pages.same, look);
  const [found, wrong] = [beside(changed.outcome), beside(same.outcome)];
  const all = 'changes' in changed.outcome ? changed.outcome.changes.length : 0;
  const isCompared = changed.outcome.kind === 'compared' && same.outcome.kind === 'compared';
  const entry = {
    seed,
    kind,
    move,
    ...look,
    isEqual: still.isEqual,
    isCompared,
    found,
    all,
    wrong,
  };
  const line = JSON.stringify(entry);
  await appendFile(out, `${line}\n`);
  process.stdout.write(`${line}\n`);
}
await browsers.close();
