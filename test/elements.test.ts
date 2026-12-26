import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Change } from '../src/compare.ts';
import { pairElements, roundingFilter } from '../src/elements.ts';
import type { Box } from '../src/inpage.ts';
import { Canvas } from './drawing.ts';

const top: Box = [0, 10, 100, 20, 'p.top', 1];
const middle: Box = [0, 40, 100, 20, 'p.middle', 2];
const bottom: Box = [0, 70, 100, 20, 'p.bottom', 3];

/** The same element, lower and taller by the given amounts. */
function moved([x, y, width, height, name, content]: Box, down: number, taller = 0): Box {
  return [x, y + down, width, height + taller, name, content];
}

function isRounding(change: Change, after: Box[], other = new Canvas(100, 130)): boolean {
  const before = [top, middle, bottom];
  const one = new Canvas(100, 120);
  return roundingFilter(one, other, before, after, pairElements(before, after))(change);
}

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

test('takes a row for rounding when all around it moved by the same part of a pixel', () => {
  const after = [top, middle, bottom].map((box) => moved(box, 5.4));
  assert.ok(isRounding(row, after));
});

test('takes a row for a change when what is around it moved otherwise than the pictures', () => {
  for (const down of [6, 5, 4.4, 0]) {
    const after = [top, middle, bottom].map((box) => moved(box, down));
    assert.ok(!isRounding(row, after), `${down}`);
  }
});

test('takes a row for a change when one side of it moved more', () => {
  assert.ok(!isRounding(row, [moved(top, 5.4), moved(middle, 5.4), moved(bottom, 6.4)]));
});

test('takes more than a row for a change', () => {
  const rows = { ...row, after: { ...row.after, height: 2 } };
  assert.ok(
    !isRounding(
      rows,
      [top, middle, bottom].map((box) => moved(box, 5.4)),
    ),
  );
});

test('takes what looks different for rounding only when nothing about it is different', () => {
  const after = (box: Box) => [moved(top, 5.4), box, moved(bottom, 5.4)];
  assert.ok(isRounding(same, after(moved(middle, 5.4))));
  assert.ok(!isRounding(same, after(moved(middle, 5.4, 0.5))));
  assert.ok(!isRounding(same, after([0, 45.4, 100, 20, 'p.middle', 9])));
  assert.ok(!isRounding(same, after([3, 45.4, 100, 20, 'p.middle', 2])));
});

test('takes smoother edges for nothing only where something moved', () => {
  const dot = { x: 20, y: 52, width: 1, height: 1 };
  const softer = new Canvas(100, 130).fill(dot, 0xfffafafa);
  const all = [top, middle, bottom];
  assert.ok(
    isRounding(
      same,
      all.map((box) => moved(box, 5)),
      softer,
    ),
  );
  assert.ok(!isRounding({ ...same, after: same.before }, all, softer));
});

test('takes for a change what no shift can draw, whatever the elements say', () => {
  const after = [top, middle, bottom].map((box) => moved(box, 5.4));
  const dot = { x: 20, y: 52, width: 1, height: 1 };
  assert.ok(isRounding(same, after, new Canvas(100, 130).fill(dot, 0xfffcfcfc)));
  assert.ok(!isRounding(same, after, new Canvas(100, 130).fill(dot, 0xffe0e0e0)));
});

test('takes for a change what did not go as far as its elements', () => {
  const soft = new Canvas(100, 130).fill({ x: 20, y: 52, width: 1, height: 1 }, 0xfffafafa);
  const all = [top, middle, bottom];
  assert.ok(
    isRounding(
      same,
      all.map((box) => moved(box, 5.6)),
      soft,
    ),
  );
  assert.ok(
    !isRounding(
      same,
      all.map((box) => moved(box, 6)),
      soft,
    ),
  );
  assert.ok(
    !isRounding(
      same,
      all.map((box) => moved(box, 3.9)),
      soft,
    ),
  );
});
