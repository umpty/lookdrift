/** A stretch of `length` equal values, starting at `before` in the one list and at `after` in the other. */
export interface Run {
  readonly before: number;
  readonly after: number;
  readonly length: number;
}

interface Span {
  from: number;
  to: number;
}

const mostSteps = 4_000_000;

function uniquePairs(a: Uint32Array, b: Uint32Array, inA: Span, inB: Span): [number, number][] {
  const twice = -1;
  const seen = new Map<number, number>();
  for (let i = inA.from; i < inA.to; i++) {
    const value = a[i] ?? 0;
    seen.set(value, seen.has(value) ? twice : i);
  }
  const partner = new Map<number, number>();
  for (let j = inB.from; j < inB.to; j++) {
    const i = seen.get(b[j] ?? 0);
    if (i !== undefined && i !== twice) {
      partner.set(i, partner.has(i) ? twice : j);
    }
  }
  return [...partner].filter(([, j]) => j !== twice).sort(([one], [other]) => one - other);
}

/** The longest choice of pairs in which both sides rise. The first side has to rise already. */
export function longestRising(pairs: readonly [number, number][]): [number, number][] {
  const tails: number[] = [];
  const previous: number[] = [];
  for (const [index, [, value]] of pairs.entries()) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((pairs[tails[middle] ?? 0]?.[1] ?? 0) < value) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    previous.push(tails[low - 1] ?? -1);
    tails[low] = index;
  }
  const rising: [number, number][] = [];
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index] ?? -1) {
    const pair = pairs[index];
    if (pair) {
      rising.push(pair);
    }
  }
  return rising.reverse();
}

function commonByTable(a: Uint32Array, b: Uint32Array, inA: Span, inB: Span): [number, number][] {
  const rows = inA.to - inA.from;
  const columns = inB.to - inB.from;
  if (rows * columns > mostSteps) {
    return [];
  }
  const wide = columns + 1;
  const best = new Uint16Array((rows + 1) * wide);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      const equal = a[inA.from + i] === b[inB.from + j];
      best[i * wide + j] = equal
        ? (best[(i + 1) * wide + j + 1] ?? 0) + 1
        : Math.max(best[(i + 1) * wide + j] ?? 0, best[i * wide + j + 1] ?? 0);
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < rows && j < columns; ) {
    if (a[inA.from + i] === b[inB.from + j]) {
      pairs.push([inA.from + i++, inB.from + j++]);
    } else if ((best[(i + 1) * wide + j] ?? 0) >= (best[i * wide + j + 1] ?? 0)) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

/**
 * Finds which values of two lists belong together, in order, the way a comparison of texts does.
 * `unique` stops at the values that are in each list once, and what is next to those.
 */
export function align(a: Uint32Array, b: Uint32Array, how: 'unique' | 'all'): Run[] {
  const runs: Run[] = [];
  const add = (before: number, after: number, length: number) => {
    const last = runs.at(-1);
    if (last && last.before + last.length === before && last.after + last.length === after) {
      runs[runs.length - 1] = { ...last, length: last.length + length };
    } else if (length > 0) {
      runs.push({ before, after, length });
    }
  };
  const visit = (inA: Span, inB: Span, inner: boolean): void => {
    const start = { a: inA.from, b: inB.from };
    while (inA.from < inA.to && inB.from < inB.to && a[inA.from] === b[inB.from]) {
      inA.from++;
      inB.from++;
    }
    add(start.a, start.b, inA.from - start.a);
    const end = inA.to;
    while (inA.from < inA.to && inB.from < inB.to && a[inA.to - 1] === b[inB.to - 1]) {
      inA.to--;
      inB.to--;
    }
    const tail = { before: inA.to, after: inB.to, length: end - inA.to };
    if (inA.from < inA.to && inB.from < inB.to) {
      // In a part of a list with repetitions, being there once is chance. The table knows better.
      const small = (inA.to - inA.from) * (inB.to - inB.from) <= mostSteps;
      const unique = inner && (small || how === 'unique') ? [] : uniquePairs(a, b, inA, inB);
      const anchors = longestRising(unique);
      if (anchors.length > 0) {
        let from = { a: inA.from, b: inB.from };
        for (const [i, j] of anchors) {
          visit({ from: from.a, to: i }, { from: from.b, to: j }, true);
          add(i, j, 1);
          from = { a: i + 1, b: j + 1 };
        }
        visit({ from: from.a, to: inA.to }, { from: from.b, to: inB.to }, true);
      } else if (how === 'all') {
        for (const [i, j] of commonByTable(a, b, inA, inB)) {
          add(i, j, 1);
        }
      }
    }
    add(tail.before, tail.after, tail.length);
  };
  visit({ from: 0, to: a.length }, { from: 0, to: b.length }, false);
  return runs;
}
