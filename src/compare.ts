import { isDeepStrictEqual } from 'node:util';
import { align, longestRising, type Run } from './align.ts';
import type { Picture } from './png.ts';
import { area, around, grow, near, type Rect } from './rect.ts';

/** `space` is empty room that came or went, so that the things after it moved. */
type Kind = 'changed' | 'added' | 'removed' | 'space';

export interface Change {
  readonly kind: Kind;
  readonly before: Rect;
  readonly after: Rect;
}

export const ends = ['content', 'window', 'cut'] as const;

/**
 * Why a picture of a page ends where it does: with its content, as high as the window, where room can
 * be left over, or cut off because it is too long.
 */
export type End = (typeof ends)[number];

/** A row where the same thing begins in both pictures. */
export interface Hint {
  readonly x: number;
  readonly width: number;
  readonly before: number;
  readonly after: number;
}

/** What the comparison may know besides the pictures. */
export interface Help {
  readonly hints: readonly Hint[];
  /** Whether a change is a consequence that is not worth telling. */
  readonly isNothing: (change: Change) => boolean;
  /** Whether a change shows something that is known to have gone to another place. */
  readonly isMisplaced?: (change: Change) => boolean;
  /** Where the page itself ends in both pictures. What is below it was hidden in parts that scroll. */
  readonly ends?: readonly [number, number];
  readonly endings?: readonly [End, End];
  /** Looks once more at all changes together, before those that are close are put together. */
  readonly settle?: (changes: Change[]) => Change[];
  /** Whether something that is not compared can be the cause. Otherwise a consequence is never alone. */
  readonly hasHiddenCause?: boolean;
}

const ignored = 0;
const cell = 8;
const cellGap = 2;
const joinGap = 12;
const widestGap = 200;
const fewChanges = 12;
const mixedGap = 90;
/** From where on one pixel counts. */
export const clear = 3;
const faintCells = (cell * cell) / 2;
const narrowestGutter = 8;
const flimsy = 2;
const deepest = 7;
const perChange = 200;
const perNothing = 20;
const perMisplaced = 50;
const smallShare = 0.1;

interface Part {
  readonly picture: Picture;
  readonly rect: Rect;
  readonly help?: Help;
}

function pixel({ picture, rect }: Part, x: number, y: number): number {
  return picture.pixels[(rect.y + y) * picture.width + rect.x + x] ?? 0;
}

/** The largest step in one of the three colours, or 0 when one of the pixels is not compared. */
export function step(one: number, other: number): number {
  if (one === other || one === ignored || other === ignored) {
    return 0;
  }
  return Math.max(
    Math.abs((one & 255) - (other & 255)),
    Math.abs(((one >>> 8) & 255) - ((other >>> 8) & 255)),
    Math.abs(((one >>> 16) & 255) - ((other >>> 16) & 255)),
  );
}

function cut(part: Part, x: number, y: number, width: number, height: number): Part {
  return {
    ...part,
    rect: { x: part.rect.x + x, y: part.rect.y + y, width, height },
  };
}

type Axis = 'rows' | 'columns';

interface Lines {
  /** One number per row or column. Equal lines get equal numbers. */
  readonly keys: number[];
  readonly plain: boolean[];
}

const measured: Record<Axis, WeakMap<Part, Lines>> = {
  rows: new WeakMap(),
  columns: new WeakMap(),
};

function lines(part: Part, axis: Axis): Lines {
  const known = measured[axis].get(part) ?? measure(part, axis);
  measured[axis].set(part, known);
  return known;
}

function measure(part: Part, axis: Axis): Lines {
  const { picture, rect } = part;
  const byRow = axis === 'rows';
  const count = byRow ? rect.height : rect.width;
  const one = new Uint32Array(count).fill(0x811c9dc5);
  const other = new Uint32Array(count).fill(0x1b873593);
  const first = new Uint32Array(count);
  const uneven = new Uint8Array(count);
  for (let y = 0; y < rect.height; y++) {
    const start = (rect.y + y) * picture.width + rect.x;
    for (let x = 0; x < rect.width; x++) {
      const value = picture.pixels[start + x] ?? 0;
      const line = byRow ? y : x;
      if ((byRow ? x : y) === 0) {
        first[line] = value;
      } else if (value !== first[line]) {
        uneven[line] = 1;
      }
      one[line] = Math.imul((one[line] ?? 0) ^ value, 0x01000193);
      const mixed = Math.imul(((other[line] ?? 0) ^ value) + 0x7ed55d16, 0x85ebca6b);
      other[line] = mixed ^ (mixed >>> 15);
    }
  }
  return {
    keys: Array.from(one, (key, line) => key * 2 ** 21 + ((other[line] ?? 0) & 0x1fffff)),
    plain: Array.from(uneven, (value) => value === 0),
  };
}

function numbered(a: number[], b: number[]): [Uint32Array, Uint32Array] {
  const numbers = new Map<number, number>();
  const number = (key: number) => {
    const known = numbers.get(key) ?? numbers.size;
    numbers.set(key, known);
    return known;
  };
  return [Uint32Array.from(a, number), Uint32Array.from(b, number)];
}

/** Aligns between the places where the same things begin, and never across them. Undefined when there are none. */
function alignByHints(
  a: Part,
  b: Part,
  before: Uint32Array,
  after: Uint32Array,
): Run[] | undefined {
  const places: [number, number][] = [];
  for (const { x, width, before: from, after: to } of a.help?.hints ?? []) {
    const beside = x >= a.rect.x + a.rect.width || x + width <= a.rect.x;
    const [one, other] = [from - a.rect.y, to - b.rect.y];
    const inside = one >= 0 && one < before.length && other >= 0 && other < after.length;
    if (inside && !beside && one + other > 0) {
      places.push([one, other]);
    }
  }
  const rising = longestRising(places.sort(([one], [other]) => one - other));
  if (rising.length === 0) {
    return undefined;
  }
  const runs: Run[] = [];
  let [from, to] = [0, 0];
  for (const [one, other] of [...rising, [before.length, after.length] as const]) {
    if (one > from && other > to) {
      for (const run of align(before.subarray(from, one), after.subarray(to, other), 'all')) {
        runs.push({ before: run.before + from, after: run.after + to, length: run.length });
      }
    }
    if (one > from || other > to) {
      runs.push({ before: one, after: other, length: 0 });
    }
    [from, to] = [one, other];
  }
  return runs;
}

/** The stretches between the runs, as pairs of a start and a length on each side. */
function gaps(runs: Run[], before: number, after: number): [number, number, number, number][] {
  const found: [number, number, number, number][] = [];
  let a = 0;
  let b = 0;
  for (const run of [...runs, { before, after, length: 0 }]) {
    if (run.before > a || run.after > b) {
      found.push([a, run.before - a, b, run.after - b]);
    }
    a = run.before + run.length;
    b = run.after + run.length;
  }
  return found;
}

/** Whether a part has one colour. What is not compared can have any. */
function isPlain(part: Part): boolean {
  const { width, height } = part.rect;
  let first = ignored;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = pixel(part, x, y);
      if (value !== ignored) {
        first ||= value;
        if (value !== first) {
          return false;
        }
      }
    }
  }
  return true;
}

/** Adds the rows of a part to one row when they are all alike, such as those of an empty box. */
function isOneRowDeep(part: Part, row: Uint32Array): boolean {
  const { width, height } = part.rect;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = pixel(part, x, y);
      if (value !== ignored) {
        row[x] ||= value;
        if (value !== row[x]) {
          return false;
        }
      }
    }
  }
  return true;
}

/** Whether there is nothing in a part of a picture. */
export function isBlank(picture: Picture, rect: Rect): boolean {
  return isPlain({ picture, rect });
}

const mostRuns = 8;
/** The rows and columns around something that changes by itself that are not compared either. */
const margin = 2;

/**
 * The rows of a part, with those that are alike together. Rows that are not compared at all are left
 * out. Undefined when there are many different ones.
 */
function runsOf(part: Part): { readonly row: Uint32Array; count: number }[] | undefined {
  const { width, height } = part.rect;
  const runs: { readonly row: Uint32Array; count: number }[] = [];
  for (let y = 0; y < height; y++) {
    const row = Uint32Array.from({ length: width }, (_, x) => pixel(part, x, y));
    const last = runs.at(-1);
    if (row.every((value) => value === ignored)) {
      continue;
    }
    if (last && isAlike(last.row, row)) {
      row.forEach((value, x) => {
        last.row[x] ||= value;
      });
      last.count++;
    } else if (runs.length === mostRuns) {
      return undefined;
    } else {
      runs.push({ row, count: 1 });
    }
  }
  return runs;
}

function isAlike(one: Uint32Array, other: Uint32Array): boolean {
  return one.every((value, x) => {
    return value === other[x] || value === ignored || other[x] === ignored;
  });
}

/** Whether a change is about nothing but the height of one thing that is the same in all its rows. */
export function isRoomOnly({ before, after }: Change, one: Picture, other: Picture): boolean {
  if (before.width !== after.width || before.height === after.height) {
    return false;
  }
  const from = runsOf({ picture: one, rect: before });
  const to = runsOf({ picture: other, rect: after });
  if (!from || !to) {
    return false;
  }
  if (from.length === 0 || to.length === 0) {
    // Where the other side is not compared, neither is what is right at the edge of that on this one.
    const isAfter = to.length === 0;
    const [picture, rect] = isAfter ? [one, before] : [other, after];
    const [missing, left] = isAfter ? [other, after] : [one, before];
    const isBeside = [left.y - 1, left.y + left.height].some(
      (y) =>
        y >= 0 &&
        y < missing.height &&
        isIgnored({ picture: missing, rect: { ...left, y, height: 1 } }),
    );
    const inner = { ...rect, y: rect.y + margin, height: Math.max(0, rect.height - 2 * margin) };
    const isRoom =
      (left.height > 0 || isBeside) && (runsOf({ picture, rect: inner })?.length ?? 2) <= 1;
    return from.length + to.length <= 1 || isRoom;
  }
  const isSame = from.length === to.length;
  const uneven = from.filter(({ count }, at) => count !== to[at]?.count);
  return (
    isSame &&
    uneven.length <= 1 &&
    from.every(({ row }, at) => {
      const now = to[at]?.row;
      return now !== undefined && isAlike(row, now);
    })
  );
}

/**
 * All the rows around a place that are like the ones next to it. Rows that come or go there can be
 * told at any of them.
 */
export function roomAround(picture: Picture, rect: Rect): Rect {
  const row = (y: number): Part => ({ picture, rect: { ...rect, y, height: 1 } });
  let [top, bottom] = [rect.y, rect.y + rect.height];
  const above = new Uint32Array(rect.width);
  while (top > 0 && isOneRowDeep(row(top - 1), above)) {
    top--;
  }
  const below = new Uint32Array(rect.width);
  while (bottom < picture.height && isOneRowDeep(row(bottom), below)) {
    bottom++;
  }
  return { ...rect, y: top, height: bottom - top };
}

function isIgnored(part: Part): boolean {
  const { width, height } = part.rect;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixel(part, x, y) !== ignored) {
        return false;
      }
    }
  }
  return true;
}

function whole(a: Part, b: Part): Change[] {
  const noBefore = area(a.rect) === 0;
  const noAfter = area(b.rect) === 0;
  if ((noBefore || isIgnored(a)) && (noAfter || isIgnored(b))) {
    return [];
  }
  let kind: Kind = 'changed';
  if (noBefore) {
    kind = isPlain(b) ? 'space' : 'added';
  } else if (noAfter) {
    kind = isPlain(a) ? 'space' : 'removed';
  }
  return [{ kind, before: a.rect, after: b.rect }];
}

/** Where two parts of the same size differ, as rectangles around the pixels that belong together. */
function boxes(a: Part, b: Part): Change[] {
  const { width, height } = a.rect;
  const across = Math.ceil(width / cell);
  const down = Math.ceil(height / cell);
  const clearly = new Uint8Array(across * down);
  const faintly = new Uint8Array(across * down);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / cell) * across;
    for (let x = 0; x < width; x++) {
      const size = step(pixel(a, x, y), pixel(b, x, y));
      if (size > 0) {
        const at = row + Math.floor(x / cell);
        if (size >= clear) {
          clearly[at] = 1;
        } else {
          faintly[at] = (faintly[at] ?? 0) + 1;
        }
      }
    }
  }
  const differs = (at: number) => clearly[at] === 1 || (faintly[at] ?? 0) >= faintCells;
  const seen = new Uint8Array(across * down);
  const found: Change[] = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || !differs(start)) {
      continue;
    }
    seen[start] = 1;
    const queue = [start];
    let [left, top, right, bottom] = [across, down, 0, 0];
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      const x = at % across;
      const y = Math.floor(at / across);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      for (let v = Math.max(0, y - cellGap); v <= Math.min(down - 1, y + cellGap); v++) {
        for (let u = Math.max(0, x - cellGap); u <= Math.min(across - 1, x + cellGap); u++) {
          const next = v * across + u;
          if (!seen[next] && differs(next)) {
            seen[next] = 1;
            queue.push(next);
          }
        }
      }
    }
    const box = tight(a, b, {
      x: left * cell,
      y: top * cell,
      width: Math.min(width, (right + 1) * cell) - left * cell,
      height: Math.min(height, (bottom + 1) * cell) - top * cell,
    });
    found.push({
      kind: 'changed',
      before: { ...box, x: a.rect.x + box.x, y: a.rect.y + box.y },
      after: { ...box, x: b.rect.x + box.x, y: b.rect.y + box.y },
    });
  }
  return found;
}

function tight(a: Part, b: Part, box: Rect): Rect {
  let [left, top, right, bottom] = [box.x + box.width, box.y + box.height, box.x, box.y];
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      if (step(pixel(a, x, y), pixel(b, x, y)) > 0) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
      }
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function byLines(a: Part, b: Part, axis: Axis, depth: number): Change[][] {
  const one = lines(a, axis);
  const other = lines(b, axis);
  const [before, after] = numbered(one.keys, other.keys);
  const empty = one.plain.length === 0 || other.plain.length === 0;
  const onlyRoom = !one.plain.includes(false) && !other.plain.includes(false);
  const all = align(before, after, 'all');
  const firm = all.filter(
    ({ before: from, length }) =>
      length > flimsy || one.plain.slice(from, from + length).includes(false),
  );
  const hinted = axis === 'rows' ? alignByHints(a, b, before, after) : undefined;
  const ways = [all, firm, align(before, after, 'unique'), ...(hinted ? [hinted] : [])];
  const useful = ways.filter((runs, index) => {
    const telling = runs.some((run) =>
      one.plain.slice(run.before, run.before + run.length).includes(false),
    );
    return (
      !empty &&
      runs.length > 0 &&
      (telling || onlyRoom || runs === hinted) &&
      !ways.slice(0, index).some((other) => isDeepStrictEqual(runs, other))
    );
  });
  return useful.map((runs) => {
    // Room that goes after the same amount came is a consequence, such as that above a fixed footer.
    let owed = 0;
    return gaps(runs, before.length, after.length).flatMap(([from, length, to, size]) => {
      const found =
        axis === 'rows'
          ? explain(
              cut(a, 0, from, a.rect.width, length),
              cut(b, 0, to, b.rect.width, size),
              depth + 1,
            )
          : explain(
              cut(a, from, 0, length, a.rect.height),
              cut(b, to, 0, size, b.rect.height),
              depth + 1,
            );
      const isReturn = owed !== 0 && size - length === -owed;
      owed = isReturn ? 0 : owed + size - length;
      return isReturn && axis === 'rows' && found.every(({ kind }) => kind === 'space')
        ? []
        : found;
    });
  });
}

/** Splits next to each other what has empty room between it in both pictures. */
function strips(a: Part, b: Part): [number, number][] {
  const one = lines(a, 'columns').plain;
  const other = lines(b, 'columns').plain;
  const found: [number, number][] = [];
  let start = 0;
  let room = 0;
  for (let x = 0; x <= a.rect.width; x++) {
    if (x < a.rect.width && one[x] && other[x]) {
      room++;
      continue;
    }
    if (room >= narrowestGutter && x - room > start) {
      found.push([start, x - room]);
      start = x - room;
    }
    room = 0;
  }
  found.push([start, a.rect.width]);
  return found;
}

/** How much room a change takes more than before. */
function growth({ before, after }: Change): number {
  return after.height - before.height || after.width - before.width;
}

/** Leaves out room that goes after the same amount came: something moved, once. */
function withoutReturns(changes: Change[]): Change[] {
  let owed = 0;
  return changes.filter((change) => {
    const grown = growth(change);
    if (change.kind === 'space' && owed !== 0 && grown === -owed) {
      owed = 0;
      return false;
    }
    owed += grown;
    return true;
  });
}

/**
 * When one of the parts next to each other grows, the others get room below them. That room is a
 * consequence and is left out. Only the last room of a part can be one.
 */
function withoutEchoes(parts: Change[][], grown: number): Change[] {
  const real = parts.map(withoutReturns);
  if (grown === 0) {
    return real.flat();
  }
  const growthOf = ({ before, after }: Change) => after.height - before.height;
  const echoes = real.map((changes) => {
    const last = [...changes].sort((one, other) => other.after.y - one.after.y)[0];
    return last?.kind === 'space' && growthOf(last) !== 0 ? last : undefined;
  });
  // Without a part that grew on its own, one of them is no echo: the smallest, and then the first.
  const isExplained = real.some((changes, at) => changes.length > 0 && !echoes[at]);
  const [first] = echoes
    .filter((echo) => echo !== undefined)
    .sort(
      (one, other) =>
        Math.abs(growthOf(one)) - Math.abs(growthOf(other)) || one.after.y - other.after.y,
    );
  return real.flatMap((changes, at) =>
    changes.filter((change) => change !== echoes[at] || (!isExplained && change === first)),
  );
}

function cost(changes: Change[], help: Help | undefined): number {
  let sum = 0;
  for (const change of changes) {
    const { kind, before, after } = change;
    if (help?.isNothing(change)) {
      sum += perNothing;
    } else {
      const size = kind === 'space' ? 0 : area(before) + area(after);
      sum += perChange + size * (help?.isMisplaced?.(change) ? perMisplaced : 1);
    }
  }
  return sum;
}

function cheapest(options: Change[][], help: Help | undefined): Change[] {
  let [best = [], ...others] = options;
  let least = cost(best, help);
  for (const option of others) {
    const own = cost(option, help);
    if (own < least) {
      [best, least] = [option, own];
    }
  }
  return best;
}

/** Remembers the answers of a help, because the same change is part of many explanations. */
function once({ hints, isNothing, isMisplaced, hasHiddenCause = false }: Help): Help {
  const remember = (ask: (change: Change) => boolean) => {
    const known = new WeakMap<Change, boolean>();
    return (change: Change) => {
      const answer = known.get(change) ?? ask(change);
      known.set(change, answer);
      return answer;
    };
  };
  return {
    hints,
    hasHiddenCause,
    isNothing: remember(isNothing),
    ...(isMisplaced && { isMisplaced: remember(isMisplaced) }),
  };
}

/** Puts together the changes that are next to each other. */
function bands(changes: Change[]): Change[][] {
  const found: { until: number; changes: Change[] }[] = [];
  for (const change of [...changes].sort((one, other) => one.after.y - other.after.y)) {
    const last = found.at(-1);
    const until = change.after.y + change.after.height;
    if (last && change.after.y < last.until) {
      last.until = Math.max(last.until, until);
      last.changes.push(change);
    } else {
      found.push({ until, changes: [change] });
    }
  }
  return found.map((band) => band.changes);
}

/** Looks whether things next to each other changed, or only moved to the side. */
function sideways(a: Part, b: Part, band: Change[]): Change[] {
  const before = band.map((change) => change.before).reduce(around);
  const after = band.map((change) => change.after).reduce(around);
  const options = byLines(
    { picture: a.picture, rect: before },
    { picture: b.picture, rect: after },
    'columns',
    deepest,
  ).map(withoutReturns);
  return cheapest([band, ...options], a.help);
}

/** Compares parts of nearly the same height from their top and from their bottom, and leaves the rows that are over. */
function nearlyEven(a: Part, b: Part, depth: number): Change[][] {
  const { width, height } = a.rect;
  const other = b.rect.height;
  const common = Math.min(height, other);
  const over = Math.max(height, other) - common;
  if (over === 0 || over > flimsy || common === 0) {
    return [];
  }
  const [top, bottom] = [height - common, other - common];
  return [
    [
      ...explain(cut(a, 0, 0, width, common), cut(b, 0, 0, width, common), depth + 1),
      ...whole(cut(a, 0, common, width, top), cut(b, 0, common, width, bottom)),
    ],
    [
      ...whole(cut(a, 0, 0, width, top), cut(b, 0, 0, width, bottom)),
      ...explain(cut(a, 0, top, width, common), cut(b, 0, bottom, width, common), depth + 1),
    ],
  ];
}

/** Where the first rows of two pictures of the same width differ. */
export function differences(one: Picture, other: Picture, rows: number): Rect[] {
  const rect = { x: 0, y: 0, width: Math.min(one.width, other.width), height: rows };
  return boxes({ picture: one, rect }, { picture: other, rect }).map(({ before }) => before);
}

/** Whether a part of a picture is drawn like another picture of that size. */
export function isDrawnAlike(picture: Picture, rect: Rect, other: Picture): boolean {
  const { width, height } = other;
  return (
    boxes({ picture, rect }, { picture: other, rect: { x: 0, y: 0, width, height } }).length === 0
  );
}

/** The smallest set of changes that turns the one part into the other. */
function explain(a: Part, b: Part, depth: number): Change[] {
  const all = whole(a, b);
  if (area(a.rect) === 0 || area(b.rect) === 0 || all.length === 0) {
    return all;
  }
  const sameWidth = a.rect.width === b.rect.width;
  const sameHeight = a.rect.height === b.rect.height;
  const options = [all];
  if (sameWidth && sameHeight) {
    const found = boxes(a, b);
    const isSmall = cost(found, undefined) <= smallShare * cost(all, undefined) + perChange;
    // Rows that moved within a page of the same height differ little, and are not what changed.
    if (isSmall && !found.some((change) => a.help?.isMisplaced?.(change))) {
      return depth < deepest ? bands(found).flatMap((band) => sideways(a, b, band)) : found;
    }
    options.push(found);
  }
  if (depth < deepest) {
    options.push(...(sameWidth ? nearlyEven(a, b, depth) : []));
    options.push(...(sameWidth ? byLines(a, b, 'rows', depth) : []));
    options.push(...(sameHeight ? byLines(a, b, 'columns', depth) : []));
    const parts = sameWidth && depth + 1 < deepest ? strips(a, b) : [];
    if (parts.length > 1) {
      const found = parts.map(([from, to]) =>
        explain(
          cut(a, from, 0, to - from, a.rect.height),
          cut(b, from, 0, to - from, b.rect.height),
          depth + 1,
        ),
      );
      options.push(withoutEchoes(found, b.rect.height - a.rect.height));
    }
  }
  return cheapest(options, a.help);
}

/** Puts together what is close, and what is less close when there is much of it. */
function join(changes: Change[]): Change[] {
  let joined = joinWithin(changes, joinGap, (one, other) => one.kind === other.kind);
  let few = fewChanges;
  for (let gap = joinGap * 2; gap <= widestGap && joined.length > few; gap *= 2) {
    few *= 2;
    const mixed = gap > mixedGap;
    joined = joinWithin(joined, gap, (one, other) => mixed || one.kind === other.kind);
  }
  return joined;
}

function joinWithin(
  changes: Change[],
  gap: number,
  alike: (one: Change, other: Change) => boolean,
): Change[] {
  const joined: Change[] = [];
  for (const change of changes) {
    let whole = change;
    for (let at = joined.length - 1; at >= 0; at--) {
      const other = joined[at];
      const together =
        other &&
        other.kind !== 'space' &&
        whole.kind !== 'space' &&
        alike(other, whole) &&
        near(other.before, whole.before, gap) &&
        near(other.after, whole.after, gap);
      if (together) {
        whole = {
          kind: other.kind === whole.kind ? whole.kind : 'changed',
          before: around(other.before, whole.before),
          after: around(other.after, whole.after),
        };
        joined.splice(at, 1);
        at = joined.length;
      }
    }
    joined.push(whole);
  }
  return joined;
}

/** What went and what came in the same place is one thing that changed. */
function replaced(changes: Change[], before: Picture, after: Picture): Change[] {
  const swap = new Set<Kind>(['added', 'removed']);
  const joined = joinWithin(
    changes,
    flimsy,
    (one, other) => swap.has(one.kind) && swap.has(other.kind) && one.kind !== other.kind,
  );
  return joined.flatMap((change) =>
    changes.includes(change)
      ? [change]
      : explain(
          { picture: before, rect: change.before },
          { picture: after, rect: change.after },
          deepest - 1,
        ),
  );
}

/** Takes away the empty columns that a change has on both sides of it. */
function tighten(change: Change, before: Picture, after: Picture): Change {
  if (change.kind !== 'changed' || change.before.width !== change.after.width) {
    return change;
  }
  const a: Part = { picture: before, rect: change.before };
  const b: Part = { picture: after, rect: change.after };
  const [one, other] = [lines(a, 'columns').plain, lines(b, 'columns').plain];
  const empty = one.map((plain, x) => plain && other[x] && pixel(a, x, 0) === pixel(b, x, 0));
  const left = empty.indexOf(false);
  const right = empty.lastIndexOf(false) + 1;
  const narrow = (rect: Rect) => ({ ...rect, x: rect.x + left, width: right - left });
  return left < 0
    ? change
    : { kind: 'changed', before: narrow(change.before), after: narrow(change.after) };
}

/** Whether nothing comes after a change on both sides. */
function isLast({ before, after }: Change, one: Part, other: Part): boolean {
  const isEnd = (rect: Rect, { picture, rect: page }: Part) => {
    const y = rect.y + rect.height;
    return isPlain({ picture, rect: { ...page, y, height: page.y + page.height - y } });
  };
  return isEnd(before, one) && isEnd(after, other);
}

/**
 * The rows of a change after which nothing follows on both sides, without the empty ones that are
 * told with them: there nothing tells where something begins. Undefined when something follows.
 */
export function rowsAtEnd(
  change: Change,
  one: { readonly picture: Picture; readonly rows: number },
  other: { readonly picture: Picture; readonly rows: number },
): number | undefined {
  const page = ({ picture, rows }: typeof one): Part => ({
    picture,
    rect: { x: 0, y: 0, width: picture.width, height: rows },
  });
  const [a, b] = [page(one), page(other)];
  if (!isLast(change, a, b)) {
    return undefined;
  }
  const { before, after } = change;
  const differs = (row: number) => {
    const [y, v] = [before.y + row, after.y + row];
    if (y >= one.rows || v >= other.rows) {
      return true;
    }
    for (let x = 0; x < before.width; x++) {
      if (step(pixel(a, before.x + x, y), pixel(b, after.x + x, v)) > 0) {
        return true;
      }
    }
    return false;
  };
  let [from, until] = [0, Math.max(before.height, after.height)];
  while (from < until && !differs(from)) {
    from++;
  }
  while (from < until && !differs(until - 1)) {
    until--;
  }
  return until - from;
}

/** Where the empty room at the end of a page begins, and the colour it has. */
function endOf(part: Part): { readonly row: number; readonly colour: number } {
  const { width, height } = part.rect;
  const colour = width > 0 && height > 0 ? pixel(part, 0, height - 1) : ignored;
  let row = height;
  const isEmpty = (y: number) => {
    for (let x = 0; x < width; x++) {
      if (pixel(part, x, y) !== colour) {
        return false;
      }
    }
    return true;
  };
  while (colour !== ignored && row > 0 && isEmpty(row - 1)) {
    row--;
  }
  return { row, colour };
}

/**
 * Compares two pages, and also without the empty room at their end: it often only fills the window
 * and gets smaller when the page grows.
 */
function explainPage(a: Part, b: Part): Change[] {
  const all = explain(a, b, 0);
  const [one, other] = [endOf(a), endOf(b)];
  const [roomBefore, roomAfter] = [a.rect.height - one.row, b.rect.height - other.row];
  if (one.colour !== other.colour || roomBefore === roomAfter) {
    return all;
  }
  const { width } = a.rect;
  const content = explain(cut(a, 0, 0, width, one.row), cut(b, 0, 0, width, other.row), 0);
  const room = explain(
    cut(a, 0, one.row, width, roomBefore),
    cut(b, 0, other.row, width, roomAfter),
    deepest,
  );
  return cost(content, a.help) + perNothing < cost(all, a.help) ? [...content, ...room] : all;
}

/**
 * Finds what differs between two pictures. What only moved, because of a change above or beside it,
 * is not a change.
 */
export function compare(before: Picture, after: Picture, help?: Help): Change[] {
  const width = Math.min(before.width, after.width);
  const asked = help && once(help);
  const [endBefore, endAfter] = help?.ends ?? [before.height, after.height];
  const part = (picture: Picture, y: number, end: number): Part => ({
    picture,
    rect: { x: 0, y, width, height: end - y },
    ...(asked && { help: asked }),
  });
  const parts = [
    [part(before, 0, endBefore), part(after, 0, endAfter)],
    [part(before, endBefore, before.height), part(after, endAfter, after.height)],
  ] as const;
  const found = parts.map(([a, b]) => replaced(explainPage(a, b), before, after));
  const told = found.map((some) => some.filter((change) => !asked?.isNothing(change)));
  const isTold = told.some((some) => some.length > 0) || help?.hasHiddenCause === true;
  const all = isTold ? told : found;
  const isCaused = all.flat().length > 1 || help?.hasHiddenCause === true;
  const [endingBefore, endingAfter] = help?.endings ?? ['window', 'window'];
  const isLeftOver = (change: Change, [a, b]: readonly [Part, Part]) => {
    const isLess = change.before.height > change.after.height;
    // What was pushed over the edge where a picture is cut off is said in a note.
    const isPushed = (isLess ? endingAfter : endingBefore) === 'cut';
    // A window that a page does not fill.
    const isRoom = (isLess ? endingBefore : endingAfter) === 'window';
    return (
      (isPushed || (isRoom && isRoomOnly(change, a.picture, b.picture))) && isLast(change, a, b)
    );
  };
  const real = all.flatMap((some, at) =>
    isCaused ? some.filter((change) => !isLeftOver(change, parts[at] ?? parts[0])) : some,
  );
  const settled = help?.settle?.(real) ?? real;
  const changes = join(settled).map((change) => tighten(change, before, after));
  if (before.width !== after.width) {
    const beside = (picture: Picture): Rect => ({
      x: width,
      y: 0,
      width: picture.width - width,
      height: picture.height,
    });
    const kind = before.width < after.width ? 'added' : 'removed';
    changes.push({ kind, before: beside(before), after: beside(after) });
  }
  return changes;
}

/** Takes areas out of the comparison. An area without a size covers the line where something came or went. */
export function without(picture: Picture, areas: readonly Rect[]): Picture {
  if (areas.length === 0) {
    return picture;
  }
  const { width, height } = picture;
  const pixels = picture.pixels.slice();
  for (const one of areas) {
    const { x, y, width: across, height: down } = grow(one, margin, width, height);
    for (let row = y; row < y + down; row++) {
      pixels.fill(ignored, row * width + x, row * width + x + across);
    }
  }
  return { width, height, pixels };
}
