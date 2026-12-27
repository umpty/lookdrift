import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Change, compare, without } from '../src/compare.ts';
import { helpFrom, nudgesTo, onlyMoved, pairElements } from '../src/elements.ts';
import { withHidden } from '../src/hidden.ts';
import type { Box } from '../src/inpage.ts';
import type { Rect } from '../src/rect.ts';
import { black, Canvas } from './drawing.ts';

const top: Box = [0, 10, 100, 20, 'p.top', 1];
const middle: Box = [0, 40, 100, 20, 'p.middle', 2];
const bottom: Box = [0, 70, 100, 20, 'p.bottom', 3];

/** The same element, lower and taller by the given amounts. */
function moved([x, y, width, height, name, content]: Box, down: number, taller = 0): Box {
  return [x, y + down, width, height + taller, name, content];
}

interface Moves {
  /** How far the elements are from where they were in the picture with the shift undone. */
  readonly rest?: number;
  /** The elements of the new page. */
  readonly after: Box[];
  /** What the new page shows when its shift is undone. */
  readonly undone?: Canvas;
  /** What did not go along. */
  readonly still?: Rect[];
}

const old: Box[] = [top, middle, bottom];

/** A page with something to see in each element. */
function drawn(height = 120): Canvas {
  const canvas = new Canvas(100, height);
  for (const [at, y] of [12, 42, 72].entries()) {
    canvas.text(5, y, 60, at);
  }
  return canvas;
}

function isNothing(change: Change, { after, undone, still = [], rest = 0 }: Moves): boolean {
  const before = { picture: drawn(), elements: old, page: 120, end: 'content' as const };
  const now = {
    picture: new Canvas(100, 130),
    elements: after,
    page: 130,
    end: 'content' as const,
  };
  const elements = old.map((box) => moved(box, rest));
  const proof = undone && {
    ...before,
    picture: undone,
    elements,
    page: undone.height,
    by: 0,
    still,
  };
  return helpFrom(before, now, proof ? [proof] : []).isNothing(change);
}

const all = (down: number) => old.map((box) => moved(box, down));
const row: Change = {
  kind: 'space',
  before: { x: 0, y: 65, width: 100, height: 0 },
  after: { x: 0, y: 70, width: 100, height: 1 },
};
const same: Change = {
  kind: 'changed',
  before: { x: 5, y: 45, width: 50, height: 5 },
  after: { x: 5, y: 50, width: 50, height: 5 },
};

test('takes nothing for rounding without a proof', () => {
  assert.ok(!isNothing(row, { after: all(5.4) }));
  assert.ok(!isNothing(same, { after: all(5.4) }));
});

test('takes for rounding what is drawn as before when the shift is undone', () => {
  for (const change of [row, same]) {
    assert.ok(isNothing(change, { after: all(5.4), undone: drawn() }));
  }
});

test('takes for a change what is drawn in another way when the shift is undone', () => {
  const dot = { x: 20, y: 47, width: 1, height: 1 };
  assert.ok(!isNothing(same, { after: all(5.4), undone: drawn().fill(dot, 0xfffafafa) }));
  const lower = new Canvas(100, 120);
  lower.text(5, 12, 60, 0);
  lower.text(5, 42, 60, 1);
  lower.text(5, 73, 60, 2);
  assert.ok(!isNothing(row, { after: all(5.4), undone: lower }));
});

test('takes for a change what moved otherwise than its elements', () => {
  assert.ok(!isNothing(same, { after: all(7), undone: drawn() }));
  const uneven = [moved(top, 5.4), moved(middle, 5.4), moved(bottom, 6.4)];
  assert.ok(!isNothing(row, { after: uneven, undone: drawn() }));
});

test('proves nothing with a picture in which the shift is not undone', () => {
  assert.ok(!isNothing(same, { after: all(5.4), undone: drawn(), rest: 0.4 }));
});

test('proves nothing about what was not in the old page', () => {
  const place = { x: 5, y: 0, width: 50, height: 5 };
  const change: Change = { kind: 'changed', before: place, after: { ...place, y: 5 } };
  const lower = new Canvas(100, 121);
  for (const [at, y] of [13, 43, 73].entries()) {
    lower.text(5, y, 60, at);
  }
  assert.ok(!isNothing(change, { after: all(5.4), undone: lower, rest: 1 }));
});

test('proves nothing where something stayed when the page was moved', () => {
  const rect = { x: 20, y: 52, width: 1, height: 1 };
  assert.ok(!isNothing(same, { after: all(5.4), undone: drawn(), still: [rect] }));
  assert.ok(isNothing(same, { after: all(5.4), undone: drawn(), still: [{ ...rect, y: 90 }] }));
});

test('takes more than a few rows for a change', () => {
  const rows = { ...row, after: { ...row.after, height: 5 } };
  assert.ok(!isNothing(rows, { after: all(5.4), undone: drawn() }));
});

test('takes a row that is cut off otherwise at the end of a page for rounding, and nothing more', () => {
  const page = (down: number, rows: number) => {
    const canvas = new Canvas(100, 120).fill({ x: 0, y: 0, width: 100, height: down }, 0xff2244cc);
    canvas.text(5, 12 + down, 60, 0);
    return canvas
      .text(5, 40 + down, 60, 1)
      .fill({ x: 0, y: 40 + down + rows, width: 100, height: 80 }, 0xffffffff);
  };
  const list: Box = [0, 30, 100, 10.4, 'ul', 2];
  const told = (undone: Canvas) => {
    const view = { page: 120, end: 'window' as const };
    const before = { ...view, picture: page(0, 0), elements: [top, list] };
    const elements = [moved(top, 20.4), moved(list, 20.4)];
    const after = { ...view, picture: page(20, 1), elements };
    const proof = { ...before, picture: undone, by: 0, still: [] };
    const help = helpFrom(before, after, [proof]);
    return compare(before.picture, after.picture, help).map(({ after: { y } }) => y);
  };
  assert.deepEqual(told(page(0, 0)), [0]);
  assert.equal(told(page(0, 1)).length, 2);
});

test('takes a single pixel for rounding too when its element is drawn as before', () => {
  const list: Box = [0, 10, 100, 100, 'ul', 1];
  const dot = { x: 2, y: 47, width: 1, height: 1 };
  const page = (colour: number) => new Canvas(100, 120).fill(dot, colour);
  const view = { page: 120, end: 'content' as const, elements: [list], by: 0, still: [] };
  const [before, after] = [0xffd6d6d6, 0xffdcdcdc].map((value) => ({
    ...view,
    picture: page(value),
  }));
  assert.ok(before && after);
  const change: Change = { kind: 'changed', before: dot, after: dot };
  assert.ok(helpFrom(before, after, [before]).isNothing(change));
  assert.ok(!helpFrom(before, after, [after]).isNothing(change));
});

test('tells what came in a box of a fixed height, and not what it pushed down', () => {
  const page = (down: number) => {
    const canvas = new Canvas(900, 800);
    canvas.fill({ x: 20, y: 100, width: 200, height: down }, 0xff2244cc);
    const elements: Box[] = [];
    for (let line = 0; line < 6; line++) {
      const y = 110 + down + line * 40;
      canvas.text(20, y, 60, 10 + line);
      elements.push([20, y - 5, 200, 22, 'p', line]);
    }
    canvas.fill({ x: 0, y: 780, width: 900, height: 20 }, 0xff884400);
    return { picture: canvas, elements, page: 800, end: 'window' as const };
  };
  const [before, after] = [page(0), page(30)];
  const help = helpFrom(before, after, []);
  const kinds = compare(before.picture, after.picture, help).map(({ kind }) => kind);
  assert.deepEqual(kinds, ['space']);
});

/** The changes from a page to one with 20 rows more at its top, by what the page shows when it is moved back. */
function belowBanner(undone: Canvas, by = -20): string[] {
  const view = { page: 120, end: 'window' as const, elements: [] };
  const before = { ...view, picture: drawn() };
  const picture = new Canvas(100, 120).fill({ x: 0, y: 0, width: 100, height: 20 }, 0xff2244cc);
  for (const [at, y] of [32, 62, 92].entries()) {
    picture.text(5, y, 60, at);
  }
  // The same words with an edge that is smoothed in another way.
  const after = {
    ...view,
    picture: picture.fill({ x: 64, y: 66, width: 2, height: 2 }, 0xff808080),
  };
  const help = helpFrom(before, after, [{ ...before, picture: undone, by, still: [] }]);
  return compare(before.picture, after.picture, help).map(({ after: { y } }) => `${y}`);
}

test('takes all for moved when a page that is moved back is as it was', () => {
  assert.deepEqual(belowBanner(drawn()), ['0']);
});

test('tells all that differs when a page that is moved back is not as it was', () => {
  assert.ok(
    belowBanner(drawn().fill({ x: 90, y: 60, width: 3, height: 3 }, 0xff2244cc)).length > 1,
  );
});

test('tells what came by another way than the page was moved back', () => {
  assert.ok(belowBanner(drawn(), -23).length > 1);
});

test('takes for moved only what moved as far, inside a page that is drawn as before', () => {
  const view = { page: 120, end: 'content' as const, elements: [] };
  const before = { ...view, picture: drawn(160) };
  const after = { ...view, page: 140, picture: new Canvas(100, 180) };
  const undone = { ...before, by: -20, still: [] };
  const at = (y: number, height: number, down: number, taller = 0): Change => ({
    kind: 'changed',
    before: { x: 5, y, width: 50, height },
    after: { x: 5, y: y + down, width: 50, height: height + taller },
  });
  const isMoved = onlyMoved(before, after, new Map(), [undone]);
  assert.ok(isMoved(at(50, 10, 20)));
  assert.ok(!isMoved(at(50, 10, 20, 30)));
  assert.ok(!isMoved(at(50, 10, 0)));
  assert.ok(!isMoved(at(130, 10, 20)));
  assert.ok(!onlyMoved(before, after, new Map(), [{ ...undone, page: 121 }])(at(50, 10, 20)));
  const spot = { x: 80, y: 100, width: 5, height: 5 };
  const spotted = { ...undone, picture: drawn(160).fill(spot, 0xff2244cc) };
  assert.ok(!onlyMoved(before, after, new Map(), [spotted])(at(50, 10, 20)));
  const masked = { ...after, picture: without(after.picture, [{ ...spot, y: 120 }]) };
  assert.ok(onlyMoved(before, masked, new Map(), [spotted])(at(50, 10, 20)));
});

test('takes nothing for moved when only the end of a page is as before', () => {
  const view = { page: 120, end: 'content' as const, elements: [] };
  const before = { ...view, picture: drawn() };
  const after = { ...view, page: 140, picture: new Canvas(100, 140) };
  const undone = {
    ...before,
    picture: drawn().fill({ x: 5, y: 12, width: 60, height: 12 }, black),
  };
  const isMoved = onlyMoved(before, after, new Map(), [{ ...undone, by: -20, still: [] }]);
  const room = (y: number): Change => ({
    kind: 'space',
    before: { x: 0, y, width: 100, height: 0 },
    after: { x: 0, y: y + 19, width: 100, height: 1 },
  });
  for (const y of [24, 38, 47, 60]) {
    assert.ok(!isMoved(room(y)), `${y}`);
  }
});

test('takes nothing for moved where an element moved nearly as far', () => {
  const view = { page: 120, end: 'content' as const };
  const before = { ...view, picture: drawn(), elements: old };
  const proof = { ...before, by: -21, still: [] };
  const room: Change = {
    kind: 'space',
    before: { x: 0, y: 11, width: 100, height: 0 },
    after: { x: 0, y: 31, width: 100, height: 1 },
  };
  const answer = (elements: Box[]) => {
    const after = { ...view, page: 141, picture: new Canvas(100, 141), elements };
    return onlyMoved(before, after, pairElements(old, elements), [proof])(room);
  };
  assert.ok(answer(all(21)));
  assert.ok(answer([moved(top, 0), moved(middle, 21), moved(bottom, 21)]));
  assert.ok(!answer([moved(top, 20), moved(middle, 21), moved(bottom, 21)]));
});

test('tells one of two changes that a single difference is told as', () => {
  const view = { page: 120, end: 'content' as const };
  const before = { ...view, picture: drawn(), elements: old };
  const after = { ...view, page: 130, picture: new Canvas(100, 130), elements: all(5.4) };
  const words: Change = { ...same, after: { ...same.after, height: 6 } };
  // Right at the lower edge of the element, so what is above and below it is farther away.
  const edge: Change = {
    kind: 'space',
    before: { x: 0, y: 57, width: 100, height: 0 },
    after: { x: 0, y: 62, width: 100, height: 1 },
  };
  const settled = (changes: Change[], ...spots: Rect[]) => {
    const picture = drawn();
    for (const spot of spots) {
      picture.fill(spot, 0xff2244cc);
    }
    const help = helpFrom(before, after, [{ ...before, picture, by: -5.4, still: [] }]);
    return help.settle?.(changes);
  };
  const [inWords, inRow] = [47, 58].map((y) => ({ x: 20, y, width: 3, height: 3 }));
  assert.ok(inWords && inRow);
  const both = [words, edge];
  assert.deepEqual(settled(both, inWords), [words]);
  assert.deepEqual(settled(both, inRow), [edge]);
  assert.deepEqual(settled(both, inWords, inRow), both);
  const again = {
    ...words,
    before: { ...words.before, height: 4 },
    after: { ...words.after, height: 5 },
  };
  assert.equal(settled([words, again], inWords)?.length, 1);
});

test('tells no row that came as a part of what is drawn in another way', () => {
  const view = { page: 120, end: 'content' as const };
  const before = { ...view, picture: drawn(), elements: old };
  const after = { ...view, page: 130, picture: new Canvas(100, 130), elements: all(5.4) };
  const dot = { x: 20, y: 50, width: 3, height: 3 };
  const undone = { ...before, picture: drawn().fill(dot, 0xff2244cc), by: 0, still: [] };
  const beside: Change = {
    kind: 'space',
    before: { x: 0, y: 54, width: 100, height: 0 },
    after: { x: 0, y: 59, width: 100, height: 1 },
  };
  const kinds = withHidden(before, after, [undone], [beside], []).map(({ kind }) => kind);
  assert.deepEqual(kinds, ['changed']);
});

test('undoes the shifts that most elements have', () => {
  const after = [moved(top, 5.4), moved(middle, 8), moved(bottom, 8)];
  const [first = 0, second = 0, ...others] = nudgesTo(old, 'chromium')(after);
  assert.ok(Math.abs(first + 8) < 0.01 && Math.abs(second + 5.4) < 0.01);
  assert.equal(others.length, 0);
  assert.deepEqual(nudgesTo(old, 'firefox')(old), []);
});
