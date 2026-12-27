import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Change } from '../src/compare.ts';
import { helpFrom, nudgesTo } from '../src/elements.ts';
import type { Box } from '../src/inpage.ts';
import { Canvas } from './drawing.ts';

const top: Box = [0, 10, 100, 20, 'p.top', 1];
const middle: Box = [0, 40, 100, 20, 'p.middle', 2];
const bottom: Box = [0, 70, 100, 20, 'p.bottom', 3];

/** The same element, lower and taller by the given amounts. */
function moved([x, y, width, height, name, content]: Box, down: number, taller = 0): Box {
  return [x, y + down, width, height + taller, name, content];
}

interface Moves {
  /** The elements of the new page. */
  readonly after: Box[];
  /** What the new page shows when its shift is undone. */
  readonly undone?: Canvas;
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

function isNothing(change: Change, { after, undone }: Moves): boolean {
  const before = { picture: drawn(), elements: old, page: 120 };
  const now = { picture: new Canvas(100, 130), elements: after, page: 130 };
  const proof = undone && { picture: undone, elements: old, page: undone.height };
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

test('takes more than a row for a change', () => {
  const rows = { ...row, after: { ...row.after, height: 2 } };
  assert.ok(!isNothing(rows, { after: all(5.4), undone: drawn() }));
});

test('undoes the shifts that most elements have', () => {
  const after = [moved(top, 5.4), moved(middle, 8), moved(bottom, 8)];
  const [first = 0, second = 0, ...others] = nudgesTo(old, 'chromium')(after);
  assert.ok(Math.abs(first + 8) < 0.01 && Math.abs(second + 5.4) < 0.01);
  assert.equal(others.length, 0);
  assert.deepEqual(nudgesTo(old, 'firefox')(old), []);
});
