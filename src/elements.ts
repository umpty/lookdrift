import { align } from './align.ts';
import {
  type Change,
  clear,
  type End,
  type Help,
  type Hint,
  isBlank,
  isDrawnAlike,
  roomAround,
  rowsAtEnd,
  step,
  without,
} from './compare.ts';
import type { Box } from './inpage.ts';
import type { Picture } from './png.ts';
import { near, type Rect } from './rect.ts';
import type { BrowserName } from './settings.ts';

interface Moved {
  readonly down: number;
  readonly right: number;
}

const same = 0.05;
const reach = 2;
const sliver = 0.002;
const nearly = 0.03;
const mostNudges = 6;
const farthest = 400;
/** By how many rows rounding can make a change higher, where something is cut off. */
const mostGrown = 4;
/** How many changes are held against the others one by one, which takes time for each. */
const mostDoubtful = 12;
/** How far a row can be from where it would be without rounding, when two things were rounded. */
const uneven = 2;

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

/** Tells whether a change is said to be in one place while the elements in it came from another. */
function misplaced(pairs: ReadonlyMap<Box, Box>): (change: Change) => boolean {
  const moved = [...pairs].filter(([now, old]) => Math.abs(now[1] - old[1]) >= 1);
  return ({ kind, before, after }) => {
    const down = after.y - before.y;
    return (
      kind === 'changed' &&
      moved.some(([[x, y, width, height], [, from]]) => {
        const overlap = Math.min(y + height, after.y + after.height) - Math.max(y, after.y);
        return (
          Math.abs(y - from - down) >= 1 &&
          x < after.x + after.width &&
          after.x < x + width &&
          // It decides what is drawn there, or it is one of the things in there.
          (overlap >= height - 1 || (overlap * 2 > after.height && height <= after.height * 3))
        );
      })
    );
  };
}

/** The elements that decide how an area is drawn: those in it, or else the smallest around it. */
function deciding(boxes: readonly Box[], area: Rect): Box[] {
  const close = boxes.filter((box) => near(rectOf(box), area, reach));
  const over = close.filter((box) => near(rectOf(box), area, -1));
  const touching = over.length > 0 ? over : close;
  const inside = touching.filter((box) => !contains(rectOf(box), area));
  if (inside.length > 0) {
    return inside;
  }
  return touching.sort((one, other) => one[2] * one[3] - other[2] * other[3]).slice(0, 1);
}

/** An element with the edge that tells how far it moved: 0 for its top, 1 for its bottom. */
interface Edge {
  readonly box: Box;
  readonly end: 0 | 1;
}

const edgeOf = ([, y, , height]: Box, end: 0 | 1) => y + end * height;

/**
 * The elements right above and right below an empty line, with their edges on that side. The top of
 * something that grew tells nothing about what is below it.
 */
function neighbours(boxes: readonly Box[], { x, y, width, height }: Rect): Edge[] {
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
  return [
    ...(above ? [{ box: above, end: 1 } as const] : []),
    ...(below ? [{ box: below, end: 0 } as const] : []),
  ];
}

function movedBy({ box, end }: Edge, pairs: ReadonlyMap<Box, Box>): Moved | undefined {
  const old = pairs.get(box);
  return old && { down: edgeOf(box, end) - edgeOf(old, end), right: box[0] - old[0] };
}

/** How far all of them moved down, when that is the same for all. */
function movedAlike(moved: readonly (Moved | undefined)[]): number | undefined {
  const [first] = moved;
  const alike = moved.every(
    (one) => one && first && Math.abs(one.right) < same && Math.abs(one.down - first.down) < same,
  );
  return alike ? first?.down : undefined;
}

export function isOneRow({ before, after }: Change): boolean {
  const empty = before.height === 0 || after.height === 0;
  return empty && Math.abs(after.height - before.height) === 1;
}

/**
 * By how much to move the new page so that what had moved is where it was. Then a browser has to draw
 * it exactly as it did. The shifts that most elements have are the first.
 */
export function nudgesTo(
  boxesBefore: readonly Box[],
  browser: BrowserName,
): (boxes: readonly Box[]) => number[] {
  // The places that a browser can put things in are this many parts of a pixel apart.
  const unit = browser === 'firefox' ? 60 : 64;
  return (boxes) => {
    const seen = new Map<number, number>();
    for (const [now, old] of pairElements(boxesBefore, boxes)) {
      const parts = Math.round((old[1] - now[1]) * unit);
      if (parts !== 0) {
        seen.set(parts, (seen.get(parts) ?? 0) + 1);
      }
    }
    return [...seen]
      .sort(([, one], [, other]) => other - one)
      .slice(0, mostNudges)
      .map(([parts]) => parts / unit + Math.sign(parts) * sliver);
  };
}

/** A picture of a page with what is known of it. */
export interface View {
  readonly picture: Picture;
  readonly elements: readonly Box[];
  /** The rows of the page itself. Below it is what was hidden in parts that scroll. */
  readonly page: number;
  readonly end: End;
}

/** A picture of the new page after it was moved. */
export interface Proof extends View {
  /** How far down it was moved. */
  readonly by: number;
  /** Where the things were that did not go along. A change there is not proven to be nothing. */
  readonly still: readonly Rect[];
}

/**
 * The place of a row that came or went, with what is above and below it. In empty room such a row can
 * be told at any place, so all of the room is in it.
 */
function withNeighbours(
  picture: Picture,
  area: Rect,
  boxes: readonly Box[],
  from: number,
  until: number,
): Rect {
  const room = roomAround(picture, area);
  const [above, below] = [area.y, area.y + area.height].map((edge, at) => {
    const ends = boxes
      .filter(([x, , width]) => x < area.x + area.width && area.x < x + width)
      .map(([, y, , tall]) => (at === 0 ? y + tall : y))
      .filter((end) => (at === 0 ? end <= edge + reach : end >= edge - reach));
    const near = at === 0 ? Math.max(from, ...ends) : Math.min(until, ...ends);
    return Math.max(edge - farthest, Math.min(edge + farthest, near));
  });
  const top = Math.min(room.y, Math.floor(above ?? area.y));
  const end = Math.max(room.y + room.height, Math.ceil(below ?? area.y));
  const y = Math.max(from, top - reach);
  const bottom = Math.min(until, end + reach);
  return { ...area, y, height: Math.max(0, bottom - y) };
}

/**
 * A part of a picture, `whole` rows lower. What is not compared in the new page, which is `down` lower
 * itself, is not compared here either. Undefined when it is outside of the picture.
 */
export function cutLower(
  picture: Picture,
  { x, y, width, height }: Rect,
  whole: number,
  after: Picture,
  down: number,
): Picture | undefined {
  if (x < 0 || y + whole < 0 || x + width > picture.width || y + whole + height > picture.height) {
    return undefined;
  }
  const pixels = new Uint32Array(width * height);
  const [high, low] = [Math.floor(down), Math.ceil(down)];
  for (let row = 0; row < height; row++) {
    const from = (y + whole + row) * picture.width + x;
    const above = (y + row + high) * after.width + x;
    const below = (y + row + low) * after.width + x;
    for (let column = 0; column < width; column++) {
      const isOut = after.pixels[above + column] === 0 || after.pixels[below + column] === 0;
      pixels[row * width + column] = isOut ? 0 : (picture.pixels[from + column] ?? 0);
    }
  }
  return { width, height, pixels };
}

/** Whether an area is drawn alike in a part of a picture as `cutLower` gives it. */
function isDrawnLower(
  before: Picture,
  area: Rect,
  picture: Picture,
  whole: number,
  after: Picture,
  down: number,
): boolean {
  const { x, y, width, height } = area;
  if (x < 0 || y + whole < 0 || x + width > picture.width || y + whole + height > picture.height) {
    return false;
  }
  const [high, low] = [Math.floor(down), Math.ceil(down)];
  let isFaint = false;
  for (let row = y; row < y + height; row++) {
    const own = row * before.width + x;
    const from = (row + whole) * picture.width + x;
    for (let column = 0; column < width; column++) {
      const [one = 0, other = 0] = [before.pixels[own + column], picture.pixels[from + column]];
      if (one === other) {
        continue;
      }
      const size = step(one, other);
      const isOut =
        size === 0 ||
        after.pixels[(row + high) * after.width + x + column] === 0 ||
        after.pixels[(row + low) * after.width + x + column] === 0;
      if (!isOut && size >= clear) {
        return false;
      }
      isFaint ||= !isOut;
    }
  }
  const now = isFaint ? cutLower(picture, area, whole, after, down) : undefined;
  return now === undefined || isDrawnAlike(before, area, now);
}

/**
 * When all of a page that was moved back is drawn exactly as before, then all that moved as far only
 * moved. What did not go along would be in that picture, and what came itself begins where nothing
 * moved yet. When only a part of it is as before nothing follows from that: room of a pixel that came
 * above that part can also be told as a change in it. Such room right below what came looks like a
 * part of that, but then an element moved nearly as far and not as far.
 */
export function onlyMoved(
  { picture, page }: View,
  after: View,
  pairs: ReadonlyMap<Box, Box>,
  proofs: readonly Proof[],
) {
  const places = proofs
    .filter((proof) => proof.page === page && Math.abs(proof.by) > uneven)
    .map(({ picture: now, by }) => {
      let answer: boolean | undefined;
      const isWhole = () => {
        const all = { x: 0, y: 0, width: picture.width, height: page };
        answer ??= isDrawnLower(picture, all, now, 0, after.picture, -by);
        return answer;
      };
      return { down: -by, isWhole };
    });
  const moved = [...pairs].map(([now, old]) => ({ rect: rectOf(now), by: now[1] - old[1] }));
  return ({ before, after: place }: Change): boolean => {
    const top = place.y - before.y;
    const bottom = top + place.height - before.height;
    const isUneven = (down: number) =>
      moved.some(({ rect, by }) => {
        const off = Math.abs(by - down);
        return off > 0.5 && off <= uneven + 1 && near(rect, place, reach);
      });
    return places.some(
      ({ down, isWhole }) =>
        Math.abs(top - down) <= uneven &&
        Math.abs(bottom - down) <= uneven &&
        before.y + before.height <= page &&
        isWhole() &&
        !isUneven(down),
    );
  };
}

/**
 * When something above grows by part of a pixel, all that follows is drawn a pixel higher or lower
 * here and there, and browsers smooth edges in another way when something moved at all. This tells
 * which changes are only that, by looking at pictures in which the shift is undone:
 * there the area has to be drawn exactly as before. Nothing is guessed, so it also
 * holds for what the list of elements does not see.
 */
function provenFilter(
  old: View,
  other: View,
  pairs: ReadonlyMap<Box, Box>,
  proofs: readonly Proof[],
): (change: Change) => boolean {
  const { picture: before, elements: boxesBefore, page } = old;
  const { picture: after, elements: boxesAfter, page: pageAfter } = other;
  const isMoved = onlyMoved(old, other, pairs, proofs);
  const known = boxesAfter.filter((box) => pairs.has(box));
  // What was hidden in a part that scrolls is not next to the end of the page.
  const inPage = known.filter(([, y]) => y < pageAfter);
  const hidden = known.filter(([, y]) => y >= pageAfter);
  const views = proofs.map(({ picture, elements, still }) => ({
    picture,
    still,
    places: new Map([...pairElements(boxesBefore, elements)].map(([now, old]) => [old, now])),
  }));
  return (change) => {
    if (isMoved(change)) {
      return true;
    }
    const grown = Math.abs(change.after.height - change.before.height);
    if (views.length === 0 || change.before.width !== change.after.width) {
      return false;
    }
    const ends = [
      { picture: before, rows: page },
      { picture: after, rows: pageAfter },
    ] as const;
    if (grown > mostGrown && (rowsAtEnd(change, ...ends) ?? grown) > mostGrown) {
      return false;
    }
    const isPage = change.before.y + change.before.height <= page;
    const others = isPage ? inPage : hidden;
    const edges = neighbours(others, change.after);
    // Rows that came or went, and empty room, are told by what is above and below them. A single
    // pixel has one colour too, and is not always between two elements.
    const isRow =
      change.kind === 'space' ||
      change.before.height * change.after.height === 0 ||
      (edges.length > 0 && isBlank(before, change.before));
    const around = isRow
      ? edges
      : deciding(others, change.after).map((box): Edge => ({ box, end: 0 }));
    const moved = around.map((edge) => movedBy(edge, pairs));
    const down = movedAlike(moved);
    const lower = change.after.y - change.before.y;
    const shifts = [lower, lower + change.after.height - change.before.height];
    if (down === undefined || !shifts.some((shift) => Math.abs(shift - down) <= 1)) {
      return false;
    }
    const top = Math.min(change.before.y, change.after.y - Math.ceil(down));
    const bottom = Math.max(
      change.before.y + change.before.height,
      change.after.y + change.after.height - Math.floor(down),
    );
    if (top < 0 || bottom > before.height) {
      return false;
    }
    const part = { ...change.before, y: top, height: bottom - top };
    const [from, until] = isPage ? [0, page] : [page, before.height];
    const area = isRow ? withNeighbours(before, part, boxesBefore, from, until) : part;
    return views.some(({ picture, places, still }) => {
      if (still.some((one) => near(one, change.after, reach))) {
        return false;
      }
      const undone = around.map(({ box, end }) => {
        const old = pairs.get(box);
        const now = old && places.get(old);
        return now ? edgeOf(now, end) - edgeOf(old, end) : Number.NaN;
      });
      const [shift = Number.NaN] = undone;
      const whole = Math.round(shift);
      if (!undone.every((one) => Math.abs(one - whole) < nearly)) {
        return false;
      }
      return isDrawnLower(before, area, picture, whole, after, down);
    });
  };
}

/**
 * Tells how much more room there is between what is above and what is below a change, with what is
 * above it. Undefined when nothing that is known is below it.
 */
export function roomBetween(before: View, after: View): (change: Change) => number | undefined {
  const pairs = pairElements(before.elements, after.elements);
  const known = after.elements.filter((box) => pairs.has(box));
  return (change) => {
    const edges = neighbours(known, change.after);
    const [above, below] = [1, 0].map((end) => edges.find((edge) => edge.end === end));
    const start = above && movedBy({ box: above.box, end: 0 }, pairs);
    const next = below && movedBy(below, pairs);
    return next && next.down - (start?.down ?? 0);
  };
}

/**
 * Leaves out what only got a few rows more or less by rounding, but has another change next to it.
 * What is in that change is told already, so the rest has to be drawn as before. One difference can
 * also be told as two such changes. Each of them is then held against those that are left, so that
 * one stays for all that differs.
 */
function settled(changes: Change[], before: View, after: View, proofs: readonly Proof[]): Change[] {
  const mayBeNothing = (change: Change) => {
    const grown = Math.abs(change.after.height - change.before.height);
    return grown > 0 && grown <= mostGrown;
  };
  if (proofs.length === 0 || changes.length < 2 || !changes.some(mayBeNothing)) {
    return changes;
  }
  const pairs = pairElements(before.elements, after.elements);
  const besides = (others: readonly Change[]) => {
    const rest = (view: View, side: 'before' | 'after'): View => {
      const places = others.map((change) => change[side]);
      return { ...view, picture: without(view.picture, places) };
    };
    return provenFilter(rest(before, 'before'), rest(after, 'after'), pairs, proofs);
  };
  const isNothing = besides(changes.filter((change) => !mayBeNothing(change)));
  let left = changes.filter((change) => !mayBeNothing(change) || !isNothing(change));
  const doubtful = left.filter(mayBeNothing);
  for (const change of doubtful.length <= mostDoubtful ? doubtful : []) {
    const others = left.filter((one) => one !== change);
    if (others.length > 0 && besides(others)(change)) {
      left = others;
    }
  }
  return left;
}

/** What the elements of two pages, and pictures in which shifts are undone, tell a comparison. */
export function helpFrom(before: View, after: View, proofs: readonly Proof[]): Help {
  const pairs = pairElements(before.elements, after.elements);
  return {
    ends: [before.page, after.page],
    endings: [before.end, after.end],
    hints: hintsFrom(pairs),
    isMisplaced: misplaced(pairs),
    isNothing: provenFilter(before, after, pairs, proofs),
    settle: (changes) => settled(changes, before, after, proofs),
  };
}
