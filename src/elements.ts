import { align } from './align.ts';
import type { Change, Help, Hint } from './compare.ts';
import type { Box } from './inpage.ts';
import type { Picture } from './png.ts';
import { near, type Rect } from './rect.ts';

interface Moved {
  readonly before: Rect;
  readonly after: Rect;
  readonly down: number;
  readonly right: number;
}

const same = 0.05;
const part = 1 - same;
const reach = 2;
const softest = 16;

function rectOf([x, y, width, height]: Box): Rect {
  return { x, y, width, height };
}

function contains(outer: Rect, inner: Rect): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  );
}

/** Pairs the elements that are in both pages with the same content. */
export function pairElements(before: readonly Box[], after: readonly Box[]): Map<Box, Box> {
  const numbers = new Map<string, number>();
  const number = ([, , , , name, content]: Box) => {
    const key = `${content} ${name}`;
    const known = numbers.get(key) ?? numbers.size;
    numbers.set(key, known);
    return known;
  };
  const pairs = new Map<Box, Box>();
  const [a, b] = [before, after].map((boxes) => Uint32Array.from(boxes.map(number)));
  for (const run of a && b ? align(a, b, 'all') : []) {
    for (let at = 0; at < run.length; at++) {
      const [one, other] = [before[run.before + at], after[run.after + at]];
      if (one && other) {
        pairs.set(other, one);
      }
    }
  }
  return pairs;
}

/** Where the elements that are in both pages begin, so that repeated rows are not taken for one another. */
function hintsFrom(pairs: ReadonlyMap<Box, Box>): Hint[] {
  return [...pairs].map(([after, before]) => ({
    x: after[0],
    width: after[2],
    before: Math.round(before[1]),
    after: Math.round(after[1]),
  }));
}

/** The elements that decide how an area is drawn: those in it, or else the smallest around it. */
function deciding(boxes: readonly Box[], area: Rect): Box[] {
  const touching = boxes.filter((box) => near(rectOf(box), area, reach));
  const inside = touching.filter((box) => !contains(rectOf(box), area));
  if (inside.length > 0) {
    return inside;
  }
  return touching.sort((one, other) => one[2] * one[3] - other[2] * other[3]).slice(0, 1);
}

/** The elements right above and right below an empty line. */
function neighbours(boxes: readonly Box[], { x, y, width, height }: Rect): Box[] {
  let above: Box | undefined;
  let below: Box | undefined;
  for (const box of boxes) {
    const [left, top, wide, high] = box;
    if (left < x + width && x < left + wide) {
      if (top + high <= y + height + reach && (!above || top + high > above[1] + above[3])) {
        above = box;
      } else if (top >= y - reach && (!below || top < below[1])) {
        below = box;
      }
    }
  }
  return [above, below].filter((box) => box !== undefined);
}

/**
 * Whether every pixel of an area is one of those around the place it came from, or between them. That
 * is what a shift by part of a pixel can draw, where edges and slanted colours are smoothed again.
 */
function isBetween(from: Picture, to: Picture, area: Rect, down: number): boolean {
  const least = Math.floor(down);
  for (let y = area.y; y < area.y + area.height; y++) {
    const rows = [least - 1, least, least + 1, least + 2]
      .map((step) => y - step)
      .filter((row) => row >= 0 && row < from.height);
    for (let x = area.x; x < area.x + area.width; x++) {
      const value = to.pixels[y * to.width + x] ?? 0;
      const columns = [x - 1, x, x + 1].filter((column) => column >= 0 && column < from.width);
      const sources = rows.flatMap((row) =>
        columns.map((column) => from.pixels[row * from.width + column] ?? 0),
      );
      if (value !== 0 && !sources.includes(value) && !isWithin(value, sources)) {
        return false;
      }
    }
  }
  return true;
}

function isWithin(value: number, sources: readonly number[]): boolean {
  if (sources.length === 0 || sources.includes(0)) {
    return true;
  }
  return [0, 8, 16].every((shift) => {
    const own = (value >>> shift) & 255;
    const others = sources.map((source) => (source >>> shift) & 255);
    return own >= Math.min(...others) - softest && own <= Math.max(...others) + softest;
  });
}

function movedBy(box: Box, pairs: ReadonlyMap<Box, Box>): Moved | undefined {
  const old = pairs.get(box);
  if (!old) {
    return undefined;
  }
  const [before, after] = [rectOf(old), rectOf(box)];
  return { before, after, down: after.y - before.y, right: after.x - before.x };
}

/** How far all of them moved down, when that is the same for all. Undefined when it is not, or when nothing moved. */
function movedAlike(moved: readonly (Moved | undefined)[]): number | undefined {
  const [first] = moved;
  const alike = moved.every(
    (one) => one && first && Math.abs(one.right) < same && Math.abs(one.down - first.down) < same,
  );
  return alike && first && Math.abs(first.down) >= same ? first.down : undefined;
}

function isSameSize({ before, after }: Moved): boolean {
  return (
    Math.abs(before.width - after.width) < same && Math.abs(before.height - after.height) < same
  );
}

/** Whether a change went as far as its elements did, but for the part of a pixel that cannot be drawn. */
function isDrawnAt({ before, after }: Change, down: number | undefined): boolean {
  const above = after.y - before.y;
  const below = above + after.height - before.height;
  return down !== undefined && [above, below].every((shift) => Math.abs(down - shift) < part);
}

function isOneRow({ before, after }: Change): boolean {
  const empty = before.height === 0 || after.height === 0;
  return empty && Math.abs(after.height - before.height) === 1;
}

/**
 * Tells which changes are only another rounding. When something above grows by part of a pixel, all
 * that follows is drawn a pixel higher or lower here and there, although nothing about it changed.
 * A single row that came or went is rounding when what is above and below it moved by the same amount.
 * Anything else has to keep its content and size, and be drawn as that shift explains. Browsers also
 * smooth edges in another way when something moved by whole pixels. In every case the picture has to
 * have moved as far as the elements did.
 */
export function roundingFilter(
  before: Picture,
  after: Picture,
  boxesBefore: readonly Box[],
  boxesAfter: readonly Box[],
  pairs: ReadonlyMap<Box, Box>,
): (change: Change) => boolean {
  const known = boxesAfter.filter((box) => pairs.has(box));
  const paired = new Set(pairs.values());
  return (change) => {
    if (isOneRow(change)) {
      const around = neighbours(known, change.after).map((box) => movedBy(box, pairs));
      return isDrawnAt(change, movedAlike(around));
    }
    const grown = Math.abs(change.after.height - change.before.height);
    if (change.kind === 'space' || grown > 1) {
      return false;
    }
    const moved = deciding(boxesAfter, change.after).map((box) => movedBy(box, pairs));
    const down = movedAlike(moved);
    return (
      down !== undefined &&
      isDrawnAt(change, down) &&
      moved.every((one) => one && isSameSize(one)) &&
      deciding(boxesBefore, change.before).every((box) => paired.has(box)) &&
      isBetween(before, after, change.after, down) &&
      isBetween(after, before, change.before, -down)
    );
  };
}

/** What the elements of two pages tell a comparison of their pictures. */
export function helpFrom(
  before: Picture,
  after: Picture,
  boxesBefore: readonly Box[],
  boxesAfter: readonly Box[],
): Help {
  const pairs = pairElements(boxesBefore, boxesAfter);
  return {
    hints: hintsFrom(pairs),
    isNothing: roundingFilter(before, after, boxesBefore, boxesAfter, pairs),
  };
}
