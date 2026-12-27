import { type Change, compare, isBlank, isRoomOnly, roomAround, without } from './compare.ts';
import {
  helpFrom,
  isOneRow,
  nudgesTo,
  type Proof,
  pairElements,
  roomBetween,
  type View,
} from './elements.ts';
import { withHidden } from './hidden.ts';
import type { Box } from './inpage.ts';
import { type Named, nameAreas, nameChange } from './naming.ts';
import { decodePng, isEmpty, type Picture } from './png.ts';
import { around, near, type Rect } from './rect.ts';
import type { Look } from './settings.ts';
import { drift, proofsOf, type Side, type Taken, type Visit } from './side.ts';
import type { Nudge } from './take.ts';

export interface NamedChange extends Change {
  /** The element that changed, such as `header a.login`. */
  readonly element: string;
}

interface Pair {
  readonly before: Picture;
  readonly after: Picture;
}

export type Outcome =
  | {
      readonly kind: 'compared';
      readonly changes: readonly NamedChange[];
      /** How much of the picture changes by itself and was not compared, from 0 to 1. */
      readonly unsteady: number;
      /** Where that is. */
      readonly restless: readonly Named[];
      readonly notes: readonly string[];
      /** The path of the other page that both sides showed. */
      readonly leads?: string;
      /** Whether most of the page did not fit in the picture. */
      readonly isPartial: boolean;
      readonly pictures?: Pair;
    }
  | { readonly kind: 'added' | 'removed' | 'missing' }
  | { readonly kind: 'answers'; readonly before: string; readonly after: string }
  | { readonly kind: 'failed'; readonly reason: string; readonly notes?: readonly string[] };

/** After how many more looks a page that stays the same is believed to do so. */
const believed = 1;
/** How many more looks a change gets that is right beside something that changes by itself. */
const doubted = 3;
const besideGap = 4;
const smallElement = 100_000;
const mostUnsteady = 0.5;

/** The part of a picture that is not compared, from 0 to 1. */
function share({ pixels }: Picture): number {
  let left = 0;
  for (const value of pixels) {
    left += value === 0 ? 1 : 0;
  }
  return left / pixels.length;
}

/** Gives each change the name of its element. What changed in one small element is one change. */
function named(
  changes: readonly Change[],
  before: Taken,
  after: Taken,
  { before: one, after: other }: Pair,
): NamedChange[] {
  const found: NamedChange[] = [];
  const small = new Map<Box, number>();
  const pairs = pairElements(before.elements, after.elements);
  const paired = new Set([...pairs.keys(), ...pairs.values()]);
  for (const change of changes) {
    const { kind, name, box } = nameChange(
      change,
      before.elements,
      after.elements,
      (element) => paired.has(element),
      { before: isBlank(one, change.before), after: isBlank(other, change.after) },
    );
    const at = box && small.get(box);
    const known = at === undefined ? undefined : found[at];
    if (at !== undefined && known) {
      found[at] = {
        kind: known.kind === kind ? kind : 'changed',
        before: around(known.before, change.before),
        after: around(known.after, change.after),
        element: name,
      };
      continue;
    }
    if (box && kind !== 'space' && box[2] * box[3] <= smallElement) {
      small.set(box, found.length);
    }
    found.push({ ...change, kind, element: name });
  }
  return found;
}

function taken(visit: Visit): Taken | undefined {
  return visit.kind === 'taken' ? visit.taken : undefined;
}

/** What a side does, for people. */
function describe(visit: Visit): string {
  if (visit.kind === 'taken') {
    const { leads } = visit.taken;
    return leads === undefined ? 'shows a page' : `leads to ${leads}`;
  }
  return visit.kind === 'missing' ? 'is not there' : visit.reason;
}

function answers(before: Visit, after: Visit): Outcome {
  const [one, other] = [describe(before), describe(after)];
  const isGone = [before, after].map(({ kind }) => kind === 'missing');
  const isTaken = [before, after].map(({ kind }) => kind === 'taken');
  if (isGone[0] && isGone[1]) {
    return { kind: 'missing' };
  }
  if ((isGone[0] || isGone[1]) && (isTaken[0] || isTaken[1])) {
    return { kind: isGone[0] ? 'added' : 'removed' };
  }
  if (before.kind === 'elsewhere' && after.kind === 'elsewhere' && one === other) {
    return { kind: 'missing' };
  }
  if (before.kind === 'failed' || isTaken[0] === isTaken[1]) {
    return { kind: 'failed', reason: one === other ? one : `before ${one}, after ${other}` };
  }
  return { kind: 'answers', before: one, after: other };
}

/** One side of a comparison: its first take, its later ones, and where they differ from the first. */
class Takes {
  readonly #side: Side;
  readonly first: Taken;
  readonly picture: Picture;
  readonly pictures: Picture[];
  readonly areas: Named[];
  /** How much more room there was in later takes, and where. */
  readonly grown: { readonly at: Named; readonly by: number }[] = [];
  /** The pictures of the page after it was moved. */
  readonly proofs: Proof[] = [];
  #steady: { readonly areas: number; readonly picture: Picture };

  constructor(side: Side, first: Taken) {
    this.#side = side;
    this.first = first;
    this.picture = decodePng(first.file);
    this.pictures = [this.picture];
    this.areas = [...first.unsteady];
    this.#steady = { areas: 0, picture: this.picture };
  }

  get view(): View {
    const { elements, page, end } = this.first;
    return { picture: this.picture, elements, page, end };
  }

  /** The first picture without what changes by itself. */
  steady(): Picture {
    if (this.#steady.areas !== this.areas.length) {
      this.#steady = { areas: this.areas.length, picture: without(this.picture, this.areas) };
    }
    return this.#steady.picture;
  }

  /** Looks again. With `other` it also undoes what moved against those elements. */
  async again(path: string, look: Look, round: number, other?: readonly Box[]): Promise<void> {
    const known = [this.first.elements, ...(other ? [other] : [])];
    const nudges = known.map((boxes) => nudgesTo(boxes, look.browser));
    const nudge: Nudge = (boxes) => [...new Set(nudges.flatMap((one) => one(boxes)))];
    const mayLook = round <= this.#side.patience || (this.#side.patience > 1 && round <= longest);
    const visit = mayLook ? await this.#side.again(path, look, round, nudge) : undefined;
    if (visit?.kind !== 'taken') {
      return;
    }
    const { file, elements, page, end } = visit.taken;
    const picture = decodePng(file);
    const proofs = proofsOf(visit.taken);
    for (const { before, after } of drift(this.view, { picture, elements, page, end }, proofs)) {
      const [at] = nameAreas(this.first.elements, [before]);
      if (at) {
        this.areas.push(at);
        this.grown.push({ at, by: after.height - before.height });
      }
    }
    this.pictures.push(picture);
    this.proofs.push(...proofs);
  }

  /** The least and the most room that a place took in all takes, against the first. */
  range(place: Rect): readonly [number, number] {
    const around = roomAround(this.picture, place);
    const own = this.grown.filter(({ at }) => near(at, around, besideGap)).map(({ by }) => by);
    return [Math.min(0, ...own), Math.max(0, ...own)];
  }
}

const longest = 3 + doubted;

function isBeside({ before, after }: Change, old: Takes, now: Takes): boolean {
  return (
    old.areas.some((rect) => near(rect, before, besideGap)) ||
    now.areas.some((rect) => near(rect, after, besideGap))
  );
}

/** Whether empty room is no more than what both sides had at some time by themselves. */
function isOwnRoom(
  change: Change,
  old: Takes,
  now: Takes,
  between: (change: Change) => number | undefined,
): boolean {
  if (!isRoomOnly(change, old.steady(), now.steady())) {
    return false;
  }
  // Rows can be told anywhere in what is not compared, so the places of the elements know better.
  const grown = between(change) ?? change.after.height - change.before.height;
  const [least, most] = old.range(change.before);
  const [low, high] = now.range(change.after);
  return (
    (least < most || low < high) &&
    grown + low <= most + besideGap &&
    grown + high >= least - besideGap
  );
}

/**
 * Leaves out the rows that only came or went by rounding, but have another change next to them. What
 * is in that change is told already, so the rest has to be drawn as before.
 */
function withoutRows(changes: Change[], old: View, now: View, proofs: readonly Proof[]): Change[] {
  const others = changes.filter((change) => !isOneRow(change));
  if (others.length === 0 || others.length === changes.length) {
    return changes;
  }
  const rest = (view: View, side: 'before' | 'after'): View => ({
    ...view,
    picture: without(
      view.picture,
      others.map((change) => change[side]),
    ),
  });
  const { isNothing } = helpFrom(rest(old, 'before'), rest(now, 'after'), proofs);
  return changes.filter((change) => !isOneRow(change) || !isNothing(change));
}

/**
 * Compares two takes of a page. When they differ, each side that can be looked at again is, and
 * what differs from itself is taken out: it says nothing about the change. When one side looked
 * once like the other, there is no change at all.
 */
export async function comparePage(
  before: Side,
  after: Side,
  path: string,
  look: Look,
  first: readonly [Visit, Visit],
): Promise<Outcome> {
  const [one, other] = first.map(taken);
  if (!one || !other) {
    return answers(first[0], first[1]);
  }
  if (one.leads !== other.leads) {
    const reason = `before ${describe(first[0])}, after ${describe(first[1])}`;
    return { kind: 'failed', reason };
  }
  const notes = [...new Set([...one.notes, ...other.notes])];
  if (isEmpty(one.file) && isEmpty(other.file)) {
    return { kind: 'failed', reason: 'there is nothing to see', notes };
  }
  const isPartial = one.isPartial || other.isPartial;
  const about = { notes, isPartial, ...(one.leads !== undefined && { leads: one.leads }) };
  if (one.file.equals(other.file)) {
    return { kind: 'compared', changes: [], unsteady: 0, restless: [], ...about };
  }
  const [old, now] = [new Takes(before, one), new Takes(after, other)];
  const [a, b] = [old.picture, now.picture];
  const between = roomBetween(old.view, now.view);
  let rounds = Math.max(before.patience, after.patience);
  let changes: Change[] = [];
  let unsteady = 0;
  for (let round = 0; round <= rounds; round++) {
    if (round > 0) {
      await Promise.all([old.again(path, look, round), now.again(path, look, round, one.elements)]);
    }
    const [steadyBefore, steadyAfter] = [old.steady(), now.steady()];
    unsteady = Math.max(share(steadyBefore), share(steadyAfter));
    const hasHiddenCause = old.areas.length + now.areas.length > 0;
    const views = [
      { ...old.view, picture: steadyBefore },
      { ...now.view, picture: steadyAfter },
    ] as const;
    const isAlike = old.pictures.some((left) => now.pictures.some((right) => isSame(left, right)));
    const help = { ...helpFrom(...views, now.proofs), hasHiddenCause };
    const found = isAlike ? [] : compare(steadyBefore, steadyAfter, help);
    const told = withoutRows(found, ...views, now.proofs).filter(
      (change) => !isOwnRoom(change, old, now, between),
    );
    const restless = [
      ...old.areas.map((rect) => ({ before: rect })),
      ...now.areas.map((rect) => ({ after: rect })),
    ];
    const isBelieved = !hasHiddenCause && round >= believed && round >= rounds - 1;
    // What is hidden matters when nothing else is told, and at the end.
    const isDue = !isAlike && (told.length === 0 || isBelieved || round === rounds);
    changes = isDue ? withHidden(...views, now.proofs, told, restless) : told;
    if (changes.length === 0 || isBelieved) {
      break;
    }
    if (rounds > 1 && changes.some((change) => isBeside(change, old, now))) {
      rounds = longest;
    }
  }
  if (changes.length === 0 && unsteady > mostUnsteady) {
    return { kind: 'failed', reason: 'most of it changes by itself' };
  }
  return {
    kind: 'compared',
    changes: named(changes, one, other, { before: a, after: b }),
    unsteady,
    restless: [...now.areas, ...old.areas],
    ...about,
    ...(changes.length > 0 && { pictures: { before: a, after: b } }),
  };
}

function isSame({ width, height, pixels }: Picture, other: Picture): boolean {
  const alike = width === other.width && height === other.height;
  return alike && pixels.every((value, at) => value === other.pixels[at]);
}
