import type { Outcome } from './comparison.ts';
import { count } from './count.ts';
import type { LeftOut } from './pages.ts';
import type { Result } from './session.ts';
import type { Look } from './settings.ts';

export interface Difference {
  /** `changed`, `added`, `removed`, `space`, `new page`, `page gone` or `page answers differently`. */
  readonly what: string;
  /** The element, or for a page what it does now. */
  readonly element: string;
  readonly places: { readonly path: string; readonly look?: Look; readonly size?: string }[];
}

export interface Unchecked {
  readonly what: string;
  readonly paths: Set<string>;
}

/** Gathers the results of a run: the same change on many pages is one difference. */
export class Summary {
  readonly differences = new Map<string, Difference>();
  readonly unchecked = new Map<string, Unchecked>();
  readonly pages = new Set<string>();
  readonly differing = new Set<string>();
  failures = 0;
  pictures = 0;

  add({ path, look, outcome }: Result): void {
    if (outcome.kind === 'missing') {
      this.#note('not there on either side, or leads away', path);
      return;
    }
    if (outcome.kind === 'failed') {
      this.failures++;
      this.#note(`not compared, ${outcome.reason}`, path);
      return;
    }
    this.pages.add(path);
    if (outcome.kind === 'compared') {
      this.pictures++;
      this.#compared(path, look, outcome);
    } else {
      this.differing.add(path);
      this.#difference(...describePage(outcome), { path });
    }
  }

  /** Pages that were asked for by name have to be there. */
  demand(paths: readonly string[]): void {
    const seen = paths.filter((path) => this.pages.has(path));
    this.failures += paths.length - seen.length;
  }

  /** Puts the pages in the order they were found in. They are done in another one. */
  sort(paths: readonly string[]): void {
    const order = new Map(paths.map((path, at) => [path, at]));
    const place = (path: string) => order.get(path) ?? order.size;
    for (const { places } of this.differences.values()) {
      places.sort((one, other) => place(one.path) - place(other.path));
    }
    const differences = [...this.differences].sort(
      ([, one], [, other]) => place(one.places[0]?.path ?? '') - place(other.places[0]?.path ?? ''),
    );
    this.differences.clear();
    for (const [key, difference] of differences) {
      this.differences.set(key, difference);
    }
    for (const [what, { paths: some }] of this.unchecked) {
      const sorted = [...some].sort((one, other) => place(one) - place(other));
      this.unchecked.set(what, { what, paths: new Set(sorted) });
    }
  }

  addLeftOut(leftOut: LeftOut): void {
    for (const [reason, paths] of leftOut) {
      for (const path of paths) {
        this.#note(reason, path);
      }
    }
  }

  #compared(path: string, look: Look | undefined, outcome: Outcome & { kind: 'compared' }): void {
    for (const note of outcome.notes) {
      this.#note(note, path);
    }
    if (outcome.unsteady > 0) {
      this.#note('a part changes by itself and was not compared', path);
    }
    for (const { kind, element, before, after } of outcome.changes) {
      this.differing.add(path);
      const { width, height, x, y } = kind === 'removed' ? before : after;
      const grown = after.height - before.height || after.width - before.width;
      const size =
        kind === 'space'
          ? `${count(Math.abs(grown), 'pixel')} ${grown > 0 ? 'more' : 'less'} at ${x},${y}`
          : `${width}x${height} at ${x},${y}`;
      this.#difference(kind, element, { path, ...(look && { look }), size });
    }
  }

  #difference(what: string, element: string, place: Difference['places'][number]): void {
    const key = `${what}\n${element}`;
    const known = this.differences.get(key) ?? { what, element, places: [] };
    known.places.push(place);
    this.differences.set(key, known);
  }

  #note(what: string, path: string): void {
    const known = this.unchecked.get(what) ?? { what, paths: new Set() };
    known.paths.add(path);
    this.unchecked.set(what, known);
  }
}

function describePage(
  outcome: Exclude<Outcome, { kind: 'compared' | 'failed' | 'missing' }>,
): [string, string] {
  if (outcome.kind === 'answers') {
    return ['page answers differently', `before ${outcome.before}, after ${outcome.after}`];
  }
  return outcome.kind === 'added' ? ['new page', ''] : ['page gone', ''];
}
