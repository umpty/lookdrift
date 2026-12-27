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
  /** In which looks it was, when it is not about the whole page. */
  readonly looks: Look[];
  /** How large it is and where, when it is a part of a picture. */
  readonly sizes: Set<string>;
}

/** Gathers the results of a run: the same change on many pages is one difference. */
export class Summary {
  readonly differences = new Map<string, Difference>();
  readonly unchecked = new Map<string, Unchecked>();
  readonly pages = new Set<string>();
  readonly differing = new Set<string>();
  /** The pages that showed another page of the site, by the path of that one. */
  readonly #leads = new Map<string, Set<string>>();
  failures = 0;
  pictures = 0;

  add({ path, look, outcome }: Result): void {
    if (outcome.kind === 'missing') {
      // Without a look it is about the page. A page that was seen before cannot be missing.
      this.failures += look ? 1 : 0;
      this.#note('not there on either side, or leads away', path, look);
      return;
    }
    if (outcome.kind === 'failed') {
      this.failures++;
      this.#note(`not compared, ${outcome.reason}`, path, look);
      for (const note of outcome.notes ?? []) {
        this.#note(note, path, look);
      }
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

  /** Pages that were asked for by name have to be there, and no page may stand for several others. */
  demand(paths: readonly string[]): void {
    const leading = new Set([...this.#leads.values()].flatMap((some) => [...some]));
    const seen = paths.filter((path) => this.pages.has(path) && !leading.has(path));
    this.failures += paths.length - seen.length;
    for (const [target, all] of this.#leads) {
      if (all.size > 1) {
        this.failures++;
        for (const path of all) {
          this.#note(`not seen, they all lead to ${target}`, path);
        }
      }
    }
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
    for (const [what, note] of this.unchecked) {
      const sorted = [...note.paths].sort((one, other) => place(one) - place(other));
      this.unchecked.set(what, { ...note, paths: new Set(sorted) });
    }
  }

  /** `failing` is the reason that makes the run unfinished. */
  addLeftOut(leftOut: LeftOut, failing?: string): void {
    this.failures += failing !== undefined && leftOut.has(failing) ? 1 : 0;
    for (const [reason, paths] of leftOut) {
      for (const path of paths) {
        this.#note(reason, path);
      }
    }
  }

  #compared(path: string, look: Look | undefined, outcome: Outcome & { kind: 'compared' }): void {
    for (const note of outcome.notes) {
      this.#note(note, path, look);
    }
    if (outcome.isPartial) {
      this.failures++;
      this.#note('not compared for the most part, because it is too large', path, look);
    }
    if (outcome.leads !== undefined) {
      const known = this.#leads.get(outcome.leads) ?? new Set();
      this.#leads.set(outcome.leads, known.add(path));
    }
    for (const { element, x, y, width, height } of outcome.restless) {
      const size = `${width}x${height} at ${x},${y}`;
      this.#note(`${element} changes by itself and was not compared`, path, look, size);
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

  #note(what: string, path: string, look?: Look, size?: string): void {
    const known = this.unchecked.get(what) ?? {
      what,
      paths: new Set(),
      looks: [],
      sizes: new Set(),
    };
    known.paths.add(path);
    known.looks.push(...(look ? [look] : []));
    if (size !== undefined) {
      known.sizes.add(size);
    }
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
