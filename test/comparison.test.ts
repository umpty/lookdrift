import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comparePage } from '../src/comparison.ts';
import type { Box } from '../src/inpage.ts';
import type { Named } from '../src/naming.ts';
import { encodePng } from '../src/png.ts';
import type { Side, Visit } from '../src/side.ts';
import { black, Canvas } from './drawing.ts';

const look = { browser: 'chromium', width: 300, scheme: 'light' } as const;
const yellow = 0xff00ddff;

interface Page {
  readonly picture: Canvas;
  readonly elements?: Box[];
  /** What changed by itself while the page was taken. */
  readonly unsteady?: Named[];
}

function visitOf({ picture, elements = [], unsteady = [] }: Page): Visit {
  const [file, page] = [encodePng(picture, 1), picture.height];
  const about = { unsteady, notes: [], end: 'content' as const, isPartial: false };
  return { kind: 'taken', links: [], taken: { file, elements, page, ...about } };
}

/** A side that shows another page at each visit. */
function side(draw: (visit: number) => Page, patience = 3): Side & { visits: number } {
  return {
    patience,
    visits: 0,
    visit: async () => visitOf(draw(0)),
    async again() {
      this.visits++;
      return visitOf(draw(this.visits));
    },
  };
}

async function changes(before: Side, after: Side) {
  const first = [await before.visit('/', look), await after.visit('/', look)] as const;
  const outcome = await comparePage(before, after, '/', look, first);
  assert.equal(outcome.kind, 'compared');
  return outcome.kind === 'compared' ? outcome : assert.fail();
}

/** A page with a block of a height above two lines, and room between block and lines. */
function block(height: number, room = 20): Page {
  const picture = new Canvas(300, 700);
  picture.fill({ x: 10, y: 30, width: 280, height }, yellow);
  const elements = [0, 30 + height + room, 70 + height + room].map((y, at): Box => {
    picture.text(10, y + 5, 200, at);
    return [10, y, 200, 20, 'p', at];
  });
  return { picture, elements };
}

test('takes room for part of what changes its height, as far as both sides had it', async () => {
  const heights = [100, 140, 60, 120];
  const own = (add: number, room = 20) =>
    side((visit) => block((heights[visit % 4] ?? 0) + add, room));
  const within = await changes(own(0), own(30));
  assert.deepEqual(within.changes, []);
  assert.ok(within.restless.length > 0);
  const beyond = await changes(own(0), own(200));
  assert.ok(beyond.changes.length > 0);
});

test('leaves out on both sides what changes by itself on one, in things of another height', async () => {
  const advert = (add: number, colour: number, unsteady: Named[]) =>
    side((visit) => {
      const height = add + ([100, 140, 60, 120][visit % 4] ?? 0);
      const { picture, elements = [] } = block(height);
      const words = picture
        .text(20, 34, 60, 5)
        .fill({ x: 200, y: 34, width: 12, height: 12 }, colour);
      return { picture: words, elements, unsteady };
    });
  const whole = { x: 10, y: 34, width: 100, height: 60, element: 'div' };
  const old = advert(0, black, [whole]);
  assert.deepEqual((await changes(old, advert(30, black, []))).changes, []);
  const other = await changes(advert(0, black, [whole]), advert(30, 0xff2244cc, []));
  assert.ok(other.changes.length > 0);
});

test('tells a line that came right below something that changes its height', async () => {
  const heights = [100, 140, 60, 120];
  const page = (visit: number, isMore: boolean) => {
    const height = heights[visit % 4] ?? 0;
    const { picture, elements } = block(height, isMore ? 42 : 20);
    const more = isMore ? picture.text(10, 34 + height, 200, 9) : picture;
    return { picture: more, ...(elements && { elements }) };
  };
  const [before, after] = [side((visit) => page(visit, false)), side((visit) => page(visit, true))];
  assert.ok((await changes(before, after)).changes.length > 0);
});

test('tells what differs beside a restless place, unless it is restless too', async () => {
  const clock = (light: (visit: number) => number, first: number) =>
    side((visit) => {
      const picture = new Canvas(300, 400);
      picture.fill({ x: 10, y: 10, width: 12, height: 12 }, light(visit));
      return { picture: picture.text(24, 10, 80, first + visit) };
    });
  const [red, green] = [0xff0000ff, 0xff00aa00];
  const steady = await changes(
    clock(() => green, 1),
    clock(() => red, 50),
  );
  assert.equal(steady.changes.length, 1);
  assert.equal(steady.changes[0]?.after.width, 12);
  const seldom = await changes(
    clock(() => green, 1),
    clock((visit) => (visit > 4 ? green : red), 50),
  );
  assert.deepEqual(seldom.changes, []);
});

test('looks no more often than needed when nothing is restless', async () => {
  const plain = side(() => block(100));
  const other = side(() => ({
    picture: block(100).picture.fill({ x: 9, y: 600, width: 9, height: 9 }, black),
  }));
  assert.equal((await changes(plain, other)).changes.length, 1);
  assert.ok(plain.visits <= 2, `${plain.visits}`);
});

/** Lines of text at places with parts of a pixel, drawn at the nearest row. */
function lines(tops: readonly number[]): Page {
  const picture = new Canvas(300, 700);
  const elements = tops.map((top, at): Box => {
    picture.text(10, Math.round(top) + 4, 200, at);
    return [10, top, 200, 20, `p.n${at}`, at];
  });
  return { picture, elements };
}

test('tells a pixel of room that rounding hides', async () => {
  const same = side(() => lines([10, 40.4, 80.3, 120.3]), 1);
  const lower = side(() => lines([10, 70.5, 111.4, 151.4]), 1);
  const { changes: found } = await changes(same, lower);
  const places = found.map(({ kind, after }) => `${kind} ${after.height}`);
  assert.deepEqual(places, ['space 31', 'space 1']);
  const all = side(() => lines([10, 71.4, 111.3, 151.3]), 1);
  assert.equal((await changes(same, all)).changes.length, 1);
});

test('tells nothing that rounding hides when one side looked once like the other', async () => {
  const same = side(() => lines([10, 40.4, 80.3, 120.3]), 1);
  const first = lines([10, 70.5, 111.4, 151.4]);
  const other = side((visit) => (visit === 0 ? first : lines([10, 40.4, 80.3, 120.3])), 1);
  assert.deepEqual((await changes(same, other)).changes, []);
});
