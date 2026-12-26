import { align } from './align.ts';
import type { Change, Hint } from './compare.ts';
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
const reach = 2;
const softest = 6;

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
export function hintsFrom(pairs: ReadonlyMap<Box, Box>): Hint[] {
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

/** Whether every pixel of an area is one of the two that a shift by part of a pixel can give, or between them. */
function isBetween(from: Picture, to: Picture, area: Rect, down: number): boolean {
  const steps = [Math.floor(down), Math.ceil(down)];
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const value = to.pixels[y * to.width + x] ?? 0;
      const rows = steps.map((step) => y - step).filter((row) => row >= 0 && row < from.height);
      const sources = rows.map((row) => from.pixels[row * from.width + x] ?? 0);
      if (value === 0 || sources.length === 0 || sources.includes(value) || sources.includes(0)) {
        continue;
      }
      for (const shift of [0, 8, 16]) {
        const own = (value >>> shift) & 255;
        const others = sources.map((source) => (source >>> shift) & 255);
        if (own < Math.min(...others) - softest || own > Math.max(...others) + softest) {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * Tells which changes are only another rounding. When something above grows by part of a pixel, all
 * that follows is drawn a pixel higher or lower here and there, although nothing about it changed.
 * That holds only when every element there kept its content and its size, and moved by the same
 * amount, which is not a whole number of pixels.
 */
export function roundingFilter(
  before: Picture,
  after: Picture,
  boxesBefore: readonly Box[],
  boxesAfter: readonly Box[],
  pairs: ReadonlyMap<Box, Box>,
): (change: Change) => boolean {
  return (change) => {
    const room = change.kind === 'space';
    const find = room ? neighbours : deciding;
    const moved: Moved[] = [];
    for (const box of find(boxesAfter, change.after)) {
      const old = pairs.get(box);
      if (!old) {
        return false;
      }
      const [one, other] = [rectOf(old), rectOf(box)];
      moved.push({ before: one, after: other, down: other.y - one.y, right: other.x - one.x });
    }
    const paired = new Set(pairs.values());
    const [first] = moved;
    const fits = moved.every(
      (one) =>
        first !== undefined &&
        (room ||
          (Math.abs(one.before.width - one.after.width) < same &&
            Math.abs(one.before.height - one.after.height) < same)) &&
        Math.abs(one.right) < same &&
        Math.abs(one.down - first.down) < same,
    );
    if (!first || !fits || Math.abs(first.down - Math.round(first.down)) < same) {
      return false;
    }
    if (!find(boxesBefore, change.before).every((box) => paired.has(box))) {
      return false;
    }
    if (room) {
      return Math.abs(change.after.height - change.before.height) === 1;
    }
    return (
      isBetween(before, after, change.after, first.down) &&
      isBetween(after, before, change.before, -first.down)
    );
  };
}
