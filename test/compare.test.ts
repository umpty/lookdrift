import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Change, compare, type End, isRoomOnly, without } from '../src/compare.ts';
import type { Rect } from '../src/rect.ts';
import { black, Canvas } from './drawing.ts';

interface Options {
  /** Where things after the given line go down, and by how much. */
  readonly at?: number;
  readonly by?: number;
}

const height = 1600;

/** A page with a bar, a menu on the left and text on the right. */
function draw({ at = -1, by = 0 }: Options = {}): Canvas {
  const canvas = new Canvas(1000, height + by);
  canvas.fill({ x: 0, y: 0, width: 1000, height: 60 }, 0xff884400);
  canvas.fill({ x: 0, y: 60, width: 1000, height: 1 }, black);
  for (let item = 0; item < 10; item++) {
    canvas.text(20, 100 + item * 30, 120, 1);
  }
  for (let line = 0, y = 100; line < 40; line++, y += 30) {
    y += line === at ? by : 0;
    canvas.text(250, y, 700 - (line % 3) * 50, 200 + line);
  }
  return canvas;
}

function brief(changes: readonly Change[]): string[] {
  const text = ({ x, y, width, height: high }: Rect) => `${width}x${high}@${x},${y}`;
  return changes.map(({ kind, before, after }) => `${kind} ${text(before)} ${text(after)}`);
}

test('finds nothing between equal pictures', () => {
  assert.deepEqual(compare(draw(), draw()), []);
});

test('finds one pixel', () => {
  const after = draw().fill({ x: 700, y: 1500, width: 1, height: 1 }, 0xffe0e0e0);
  assert.deepEqual(brief(compare(draw(), after)), ['changed 1x1@700,1500 1x1@700,1500']);
});

test('finds a small step in the colour of an area', () => {
  const before = draw().fill({ x: 300, y: 1400, width: 64, height: 64 }, 0xfff0f0f0);
  const after = draw().fill({ x: 300, y: 1400, width: 64, height: 64 }, 0xfff0f0ee);
  assert.deepEqual(brief(compare(before, after)), ['changed 64x64@300,1400 64x64@300,1400']);
});

test('finds a small step in the colour of a text', () => {
  const [before, after] = [0xff333333, 0xff363636].map((colour) =>
    draw().text(250, 1400, 80, 9, colour),
  );
  assert.ok(before && after);
  assert.equal(compare(before, after).length, 1);
});

test('takes no notice of single steps that rounding makes', () => {
  const after = draw();
  for (let at = 0; at < after.pixels.length; at += 97) {
    after.pixels[at] = (after.pixels[at] ?? 0) ^ 0x000001;
  }
  assert.deepEqual(compare(draw(), after), []);
});

test('shows room that came, and not what moved because of it', () => {
  for (const by of [1, 40]) {
    const changes = brief(compare(draw(), draw({ at: 20, by })));
    assert.deepEqual(changes, [`space 1000x0@0,700 1000x${by}@0,700`]);
  }
});

test('shows room that went', () => {
  const changes = brief(compare(draw({ at: 20, by: 40 }), draw()));
  assert.deepEqual(changes, ['space 1000x40@0,700 1000x0@0,700']);
});

test('shows what came beside something that stayed', () => {
  const after = draw({ at: 3, by: 100 });
  after.fill({ x: 250, y: 190, width: 500, height: 90 }, 0xff2244cc);
  assert.deepEqual(brief(compare(draw(), after)), ['added 810x0@140,190 810x100@140,190']);
});

test('shows a change below something that moved', () => {
  const after = draw({ at: 3, by: 40 }).fill({ x: 300, y: 1500, width: 9, height: 9 }, black);
  assert.deepEqual(brief(compare(draw(), after)).sort(), [
    'changed 9x9@300,1460 9x9@300,1500',
    'space 810x0@140,190 810x40@140,190',
  ]);
});

test('shows what moved a little beside something that grew', () => {
  const page = (grown: number, down: number, right: number) => {
    const canvas = new Canvas(1000, 700 + grown);
    canvas.fill({ x: 20, y: 20, width: 400, height: 200 + grown }, 0xff2244cc);
    canvas.text(600, 40, 300, 5);
    canvas.fill({ x: 600 + right, y: 100 + down, width: 40, height: 40 }, black);
    canvas.text(600, 200 + down, 300, 6);
    canvas.text(20, 400 + grown, 900, 7);
    return canvas;
  };
  assert.equal(compare(page(0, 0, 0), page(50, 0, 0)).length, 1);
  assert.equal(compare(page(0, 0, 0), page(50, 1, 0)).length, 2);
  assert.equal(compare(page(0, 0, 0), page(50, 0, 1)).length, 2);
});

test('shows a little room below something that came, on both sides of a gap', () => {
  const page = (grown: number, down: number) => {
    const canvas = new Canvas(1000, 700 + grown + down);
    canvas.fill({ x: 20, y: 0, width: 960, height: grown }, 0xff2244cc);
    canvas.text(20, 40 + grown, 300, 5);
    canvas.text(600, 40 + grown, 300, 6);
    canvas.text(20, 200 + grown + down, 300, 7);
    canvas.text(600, 200 + grown + down, 300, 8);
    return canvas;
  };
  const kinds = compare(page(0, 0), page(50, 1)).map(({ kind }) => kind);
  assert.deepEqual(kinds.sort(), ['added', 'space']);
});

test('shows an item that came in a row, and not the ones that made room', () => {
  const bar = (seeds: number[]) => {
    const canvas = draw();
    seeds.forEach((seed, at) => {
      canvas.text(20 + at * 100, 24, 60, seed, 0xffffffff);
    });
    return canvas;
  };
  const changes = compare(bar([1, 2, 3, 4]), bar([1, 9, 2, 3, 4]));
  assert.deepEqual(brief(changes), ['added 0x12@120,24 100x12@120,24']);
});

test('puts the lines of a text together', () => {
  const [before, after] = [0, 1000].map((seed) => {
    const canvas = new Canvas(800, 1000);
    for (let line = 0; line < 30; line++) {
      canvas.text(20, 20 + line * 30, 700, seed + line);
    }
    return canvas;
  });
  assert.ok(before && after);
  assert.deepEqual(brief(compare(before, after)), ['changed 700x882@20,20 700x882@20,20']);
});

test('sees quickly that everything is different', () => {
  const [before, after] = [0xff0000ff, 0xff00ff00].map((colour) =>
    new Canvas(800, 900).fill({ x: 0, y: 0, width: 800, height: 800 }, colour),
  );
  assert.ok(before && after);
  const start = performance.now();
  assert.deepEqual(brief(compare(before, after)), ['changed 800x800@0,0 800x800@0,0']);
  assert.ok(performance.now() - start < 20_000);
});

test('shows that a page became wider than its window', () => {
  const [before, after] = [new Canvas(400, 300), new Canvas(460, 300)];
  assert.deepEqual(brief(compare(before, after)), ['added 0x300@400,0 60x300@400,0']);
  assert.deepEqual(brief(compare(after, before)), ['removed 60x300@400,0 0x300@400,0']);
});

test('does not compare what is taken out', () => {
  const area = { x: 300, y: 400, width: 200, height: 100 };
  const before = draw().fill(area, 0xff0000ff);
  const after = draw().fill(area, 0xff00ff00);
  assert.equal(compare(before, after).length, 1);
  assert.deepEqual(compare(without(before, [area]), after), []);
  assert.deepEqual(compare(before, without(after, [area])), []);
  const other = draw().fill({ ...area, y: 600 }, 0xff00ff00);
  assert.equal(compare(without(before, [area]), other).length, 1);
});

test('explains every difference: what it leaves equal is equal', () => {
  let state = 5;
  const random = (most: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 16) % most;
  };
  for (let round = 0; round < 40; round++) {
    const before = draw({ at: random(40), by: random(30) });
    const after = draw({ at: random(40), by: random(30) });
    const area = { x: random(990), y: random(1500), width: 1 + random(9), height: 1 + random(9) };
    after.fill(area, 0xff0000ff);
    const changes = compare(before, after);
    const hit = changes.some(({ after: { x, y, width, height: high } }) => {
      const across = x < area.x + area.width && area.x < x + width;
      return across && y < area.y + area.height && area.y < y + high;
    });
    assert.ok(hit, `round ${round}: ${JSON.stringify(area)} in ${brief(changes).join()}`);
  }
});

test('does not leave out a consequence when its cause is not told', () => {
  const after = draw().fill({ x: 700, y: 1500, width: 1, height: 1 }, 0xffe0e0e0);
  const help = { hints: [], isNothing: () => true };
  assert.equal(compare(draw(), after, help).length, 1);
  assert.equal(compare(draw(), after, { ...help, hasHiddenCause: true }).length, 0);
});

test('leaves out room at the end only where a page has to fill its window', () => {
  const page = (end: number, colour: number) => {
    const canvas = new Canvas(600, 700 + end);
    canvas.text(20, 40, 300, 5, colour);
    return canvas.text(20, 600, 300, 6);
  };
  const [before, after] = [page(0, black), page(30, 0xff0000ff)];
  const help = { hints: [], isNothing: () => false, hasHiddenCause: true };
  const count = (endings: [End, End]) => compare(before, after, { ...help, endings }).length;
  assert.equal(count(['content', 'content']), 2);
  assert.equal(count(['window', 'content']), 2);
  assert.equal(count(['content', 'window']), 1);
});

test('leaves out what was pushed over the edge where a picture is cut off', () => {
  const page = (down: number) => {
    const canvas = new Canvas(600, 700);
    canvas.fill({ x: 0, y: 0, width: 600, height: down }, 0xff2244cc);
    for (let line = 0; line < 40; line++) {
      canvas.text(20, 20 + down + line * 30, 300, line);
    }
    return canvas;
  };
  const help = { hints: [], isNothing: () => false };
  const count = (end: End) => {
    return compare(page(0), page(60), { ...help, endings: [end, end] }).length;
  };
  assert.deepEqual([count('content'), count('cut')], [2, 1]);
});

test('takes for room what is beside rows that are not compared, but no words', () => {
  const yellow = 0xff00ddff;
  const rect = { x: 0, y: 10, width: 100, height: 40 };
  const page = () => new Canvas(100, 100, yellow);
  const other = without(page(), [{ ...rect, height: 60 }]);
  const change = { kind: 'changed', before: rect, after: { ...rect, height: 60 } } as const;
  const edge = page().fill({ x: 20, y: 10, width: 3, height: 2 }, black);
  assert.ok(isRoomOnly(change, edge, other));
  assert.ok(!isRoomOnly(change, page().text(20, 10, 60, 1), other));
  const bar = page().fill({ x: 20, y: 25, width: 50, height: 9 }, black);
  assert.ok(!isRoomOnly(change, bar, other));
  assert.ok(!isRoomOnly(change, edge, page()));
  const gone = { ...change, after: { ...rect, height: 0 } };
  assert.ok(!isRoomOnly(gone, edge, page()));
  assert.ok(isRoomOnly(gone, edge, other));
  assert.ok(!isRoomOnly(gone, bar, other));
});
