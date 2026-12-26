import { type Change, compare, without } from './compare.ts';
import { hintsFrom, pairElements, roundingFilter } from './elements.ts';
import type { Box } from './inpage.ts';
import { decodePng, type Picture } from './png.ts';
import { around, type Rect } from './rect.ts';

import type { Look } from './settings.ts';
import { rectsOf, type Side, type Taken, type Visit } from './side.ts';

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
      readonly notes: readonly string[];
      readonly pictures?: Pair;
    }
  | { readonly kind: 'added' | 'removed' | 'missing' }
  | { readonly kind: 'answers'; readonly before: string; readonly after: string }
  | { readonly kind: 'failed'; readonly reason: string };

const rounds = 2;
const smallElement = 100_000;
const mostUnsteady = 0.5;
const landmarks = /^(header|nav|main|footer|aside|dialog|form)\b/;

interface Seen {
  readonly picture: Picture;
  readonly taken: Taken;
}

function holds([x, y, width, height]: Box, rect: Rect): boolean {
  return (
    x < rect.x + 1 &&
    y < rect.y + 1 &&
    x + width > rect.x + rect.width - 1 &&
    y + height > rect.y + rect.height - 1
  );
}

/** The smallest element around an area, and its name after the part of the page it is in. */
export function findElement(
  elements: readonly Box[],
  rect: Rect,
): { readonly name: string; readonly box?: Box } {
  const around = elements.filter((box) => holds(box, rect));
  const box = around.reduce<Box | undefined>(
    (best, one) => (best && best[2] * best[3] < one[2] * one[3] ? best : one),
    undefined,
  );
  if (!box) {
    return { name: 'page' };
  }
  const landmark = around.find((one) => landmarks.test(one[4]) && one !== box);
  return { name: landmark ? `${landmark[4]} ${box[4]}` : box[4], box };
}

/** The part of a picture that is not compared, from 0 to 1. */
function share({ pixels }: Picture): number {
  return pixels.reduce((count, value) => (value === 0 ? count + 1 : count), 0) / pixels.length;
}

/** Gives each change the name of its element. What changed in one small element is one change. */
function named(changes: readonly Change[], before: Taken, after: Taken): NamedChange[] {
  const found: NamedChange[] = [];
  const small = new Map<Box, number>();
  for (const change of changes) {
    const removed = change.kind === 'removed';
    const { name, box } = removed
      ? findElement(before.elements, change.before)
      : findElement(after.elements, change.after);
    const at = box && small.get(box);
    const known = at === undefined ? undefined : found[at];
    if (at !== undefined && known) {
      found[at] = {
        kind: known.kind === change.kind ? change.kind : 'changed',
        before: around(known.before, change.before),
        after: around(known.after, change.after),
        element: name,
      };
      continue;
    }
    if (box && change.kind !== 'space' && box[2] * box[3] <= smallElement) {
      small.set(box, found.length);
    }
    found.push({ ...change, element: name });
  }
  return found;
}

function pictureOf(taken: Taken): Seen {
  return { picture: decodePng(taken.file), taken };
}

function taken(visit: Visit): Taken | undefined {
  return visit.kind === 'taken' ? visit.taken : undefined;
}

function answers(before: Visit, after: Visit): Outcome {
  const gone = [before, after].map(({ kind }) => kind === 'missing');
  if (gone[0] && gone[1]) {
    return { kind: 'missing' };
  }
  if (gone[0] || gone[1]) {
    const other = gone[0] ? after : before;
    if (other.kind === 'taken') {
      return { kind: gone[0] ? 'added' : 'removed' };
    }
  }
  const [one, other] = [before, after].map((visit) => {
    if (visit.kind === 'taken') {
      return 'shows a page';
    }
    return visit.kind === 'missing' ? 'is not there' : visit.reason;
  });
  const both = before.kind !== 'taken' && after.kind !== 'taken';
  if (both && before.kind === 'elsewhere' && after.kind === 'elsewhere' && one === other) {
    return { kind: 'missing' };
  }
  if (both || before.kind === 'failed') {
    return { kind: 'failed', reason: one === other ? `${one}` : `before ${one}, after ${other}` };
  }
  return { kind: 'answers', before: `${one}`, after: `${other}` };
}

/**
 * Compares two takes of a page. When they differ, each side that can be looked at again is, and
 * what differs from itself is taken out: it says nothing about the change.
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
  const notes = [...new Set([...one.notes, ...other.notes])];
  if (one.file.equals(other.file)) {
    return { kind: 'compared', changes: [], unsteady: 0, notes };
  }
  const seen = { before: [pictureOf(one)], after: [pictureOf(other)] };
  const [a, b] = [seen.before[0], seen.after[0]];
  if (!a || !b) {
    return { kind: 'failed', reason: 'the browser gave no picture' };
  }
  const pairs = pairElements(one.elements, other.elements);
  const help = {
    hints: hintsFrom(pairs),
    isNothing: roundingFilter(a.picture, b.picture, one.elements, other.elements, pairs),
  };
  const areas = { before: [...one.unsteady], after: [...other.unsteady] };
  let changes: Change[] = [];
  let unsteady = 0;
  for (let round = 0; ; round++) {
    const steadyParts = [
      without(a.picture, areas.before),
      without(b.picture, areas.after),
    ] as const;
    changes = compare(...steadyParts, help);
    unsteady = Math.max(...steadyParts.map(share));
    const steady = round > 0 && areas.before.length + areas.after.length === 0;
    if (changes.length === 0 || round === rounds || steady) {
      break;
    }
    const again = await Promise.all([
      before.live ? before.again(path, look, round + 1) : undefined,
      after.live ? after.again(path, look, round + 1) : undefined,
    ]);
    const [newBefore, newAfter] = again.map((visit) => visit && taken(visit));
    if (newBefore) {
      areas.before.push(...rectsOf(a.picture, decodePng(newBefore.file)));
    }
    if (newAfter) {
      areas.after.push(...rectsOf(b.picture, decodePng(newAfter.file)));
    }
  }
  if (changes.length === 0 && unsteady > mostUnsteady) {
    return { kind: 'failed', reason: 'most of it changes by itself' };
  }
  return {
    kind: 'compared',
    changes: named(changes, one, other),
    unsteady,
    notes,
    ...(changes.length > 0 && { pictures: { before: a.picture, after: b.picture } }),
  };
}
