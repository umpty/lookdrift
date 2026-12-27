import { type Change, differences, isDrawnAlike, roomAround } from './compare.ts';
import { cutLower, isOneRow, onlyMoved, type Proof, pairElements, type View } from './elements.ts';
import type { Box } from './inpage.ts';
import { near, type Rect } from './rect.ts';

/** An element with where it was, and how far it moved down. */
interface Moved {
  readonly old: Box;
  readonly now: Box;
  readonly down: number;
}

const alike = 0.05;
const nearly = 0.03;
const reach = 2;
/** A shift that rounding can hide, in pixels. */
const [leastHidden, mostHidden] = [0.95, 6];

function touches([x, y, width, height]: Box, rect: Rect): boolean {
  return (
    x < rect.x + rect.width && rect.x < x + width && y < rect.y + rect.height && rect.y < y + height
  );
}

function holds([x, y, width, height]: Box, rect: Rect): boolean {
  return (
    x <= rect.x + 1 &&
    y <= rect.y + 1 &&
    x + width >= rect.x + rect.width - 1 &&
    y + height >= rect.y + rect.height - 1
  );
}

/** What is drawn in another way in a picture in which the shift of its element is undone. */
function redrawn(
  before: View,
  after: View,
  moved: readonly Moved[],
  proofs: readonly Proof[],
): Change[] {
  const byOld = new Map(moved.map((one) => [one.old, one]));
  const views = proofs.map((proof) => ({
    ...proof,
    undone: new Set(
      [...pairElements(before.elements, proof.elements)]
        .filter(([now, old]) => Math.abs(now[1] - old[1]) < nearly)
        .map(([, old]) => old),
    ),
  }));
  const found: Change[] = [];
  for (const { picture, undone } of views) {
    const rows = Math.min(before.page, picture.height);
    for (const rect of differences(before.picture, picture, rows)) {
      const holder = before.elements
        .filter((box) => holds(box, rect))
        .reduce<Box | undefined>(
          (best, one) => (best && best[2] * best[3] < one[2] * one[3] ? best : one),
          undefined,
        );
      const own = holder && byOld.get(holder);
      const isAlone =
        own &&
        before.elements.every((box) => {
          const other = byOld.get(box);
          const isIn = touches(box, rect) && !holds(box, rect);
          return !isIn || (other !== undefined && Math.abs(other.down - own.down) < alike);
        });
      if (!isAlone || Math.abs(own.down) < alike) {
        continue;
      }
      const place = { ...rect, y: rect.y + Math.round(own.down) };
      const isTold = found.some((change) => near(change.before, rect, reach));
      // It has to show in every picture in which that element is back in its place.
      const isSure = views
        .filter((view) => view.undone.has(own.old))
        .every((view) => {
          const now = cutLower(view.picture, rect, 0, after.picture, own.down);
          const isMoving = view.still.some((one) => near(one, place, reach));
          return now !== undefined && !isMoving && !isDrawnAlike(before.picture, rect, now);
        });
      if (undone.has(own.old) && isSure && !isTold) {
        found.push({ kind: 'changed', before: rect, after: place });
      }
    }
  }
  return found;
}

/** A place in which something is known to differ, on one side or on both. */
interface Known {
  readonly before?: Rect;
  readonly after?: Rect;
}

/** The element right above another, or the one that it is in when there is none in between. */
function above(moved: readonly Moved[], { now }: Moved): Moved | undefined {
  const [x, y, width, height] = now;
  let best: Moved | undefined;
  let edge = Number.NEGATIVE_INFINITY;
  for (const one of moved) {
    const [left, top, wide, high] = one.now;
    if (one.now === now || left >= x + width || x >= left + wide) {
      continue;
    }
    const isAround = holds(one.now, { x, y, width, height }) && high > height;
    const end = isAround ? top : top + high;
    if (end <= y + reach && end > edge) {
      [best, edge] = [one, end];
    }
  }
  return best;
}

/** Where elements next to each other got a pixel of room, or lost it. */
function apart(moved: readonly Moved[], known: readonly Known[]): Change[] {
  const found: Change[] = [];
  const isHidden = (shift: number) =>
    Math.abs(shift) >= leastHidden && Math.abs(shift) <= mostHidden;
  const all = [...new Set(moved.map(({ down }) => Math.round(down * 64)))];
  const mayBe = all.some((one) => all.some((other) => isHidden((one - other) / 64)));
  for (const one of mayBe ? moved : []) {
    const other = above(moved, one);
    const shift = other ? one.down - other.down : 0;
    const [x, y, width, height] = one.now;
    if (!isHidden(shift)) {
      continue;
    }
    const isBetween = (rect: Rect | undefined, from: number, until: number) => {
      if (!rect) {
        return false;
      }
      // The place of empty room is not exact, so a little of it can be in the next gap.
      const shared = Math.min(rect.y + rect.height, until) - Math.max(rect.y, from);
      const least = Math.min(rect.height, until - from) / 2;
      return rect.height === 0 ? rect.y > from + 1 && rect.y < until - 1 : shared > least;
    };
    const isKnown = [...known, ...found].some((place) => {
      const isGone = (place.before?.height ?? 0) > (place.after?.height ?? 0);
      return isGone || !place.after
        ? isBetween(place.before, other?.old[1] ?? 0, one.old[1] + one.old[3])
        : isBetween(place.after, other?.now[1] ?? 0, y + height);
    });
    if (!isKnown) {
      const room = Math.round(Math.abs(shift));
      const [before, after] = [Math.floor(one.old[1]), Math.floor(y)];
      const place = { x: Math.floor(x), width: Math.ceil(width) };
      found.push({
        kind: 'space',
        before: { ...place, y: before, height: shift > 0 ? 0 : room },
        after: { ...place, y: after, height: shift > 0 ? room : 0 },
      });
    }
  }
  return found;
}

/**
 * Adds the changes that do not show between the two pictures, because rounding hides them: when a page
 * moved by 37.6 pixels, what moved by 38.4 is drawn as far down. What is near a change or a restless
 * place that is known is a consequence of that. Rows of a pixel that came or went because something
 * between them moved are told by that thing.
 */
export function withHidden(
  before: View,
  after: View,
  proofs: readonly Proof[],
  told: readonly Change[],
  restless: readonly Known[],
): Change[] {
  const moved = [...pairElements(before.elements, after.elements)]
    .map(([now, old]) => ({ old, now, down: now[1] - old[1] }))
    .filter(({ old, now }) => old[1] < before.page && now[1] < after.page);
  const isNear = (one: Rect | undefined, other: Rect) =>
    one !== undefined && near(one, other, reach);
  const others = [...restless, ...told.filter((change) => !isOneRow(change))];
  const drawn = redrawn(before, after, moved, proofs).filter(
    (change) =>
      !others.some((one) => isNear(one.before, change.before) || isNear(one.after, change.after)),
  );
  const isPartOf = (row: Change) => {
    const room = roomAround(before.picture, row.before);
    return drawn.some((change) => near(room, change.before, reach));
  };
  const kept = told.filter((change) => !isOneRow(change) || !isPartOf(change));
  const all = [...kept, ...drawn];
  const isMoved = onlyMoved(before, after, proofs);
  return [...all, ...apart(moved, [...restless, ...all]).filter((change) => !isMoved(change))];
}
