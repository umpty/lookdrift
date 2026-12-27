import { createHash, hash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { addressIn, visible } from './address.ts';
import type { NamedChange } from './comparison.ts';
import { count } from './count.ts';
import { encodePng, type Picture } from './png.ts';
import type { Rect } from './rect.ts';
import type { Result } from './session.ts';
import type { Look, Settings } from './settings.ts';
import type { Summary } from './summary.ts';
import { describeNote } from './text.ts';
import type { Veil } from './veil.ts';

const context = 80;
const narrowest = 560;
const highest = 1600;
const mostCases = 36;
const mostBytes = 60_000_000;
const generator = '<meta name="generator" content="lookdrift">';

interface Cut {
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly mark: Rect;
}

interface Case {
  readonly look: Look;
  readonly before: Cut;
  readonly after: Cut;
  readonly cutOff: boolean;
  readonly paths: Set<string>;
}

/** The report cannot be written. */
export class ReportError extends Error {}

/** Throws a ReportError when a report would replace something else, or cannot be written. */
export async function checkPlace(file: string): Promise<void> {
  const name = visible(file);
  const target = resolve(file);
  const old = await lstat(target).catch(() => undefined);
  if (old && !(old.isFile() && (await Report.isThere(file)))) {
    throw new ReportError(`${name} is there and is not a report of lookdrift`);
  }
  await access(dirname(target), constants.W_OK).catch((error: unknown) => {
    throw new ReportError(`${name} cannot be written`, { cause: error });
  });
}

function crop(picture: Picture, { x, y, width, height }: Rect): Picture {
  const pixels = new Uint32Array(width * height);
  for (let row = 0; row < height; row++) {
    const start = (y + row) * picture.width + x;
    pixels.set(picture.pixels.subarray(start, start + width), row * width);
  }
  return { width, height, pixels };
}

/** Cuts the change out of a picture, with enough around it to see where it is. */
function cutOut(picture: Picture, rect: Rect): Cut {
  const width = Math.min(picture.width, Math.max(narrowest, rect.width + 2 * context));
  const middle = rect.x + rect.width / 2;
  const x = Math.round(Math.max(0, Math.min(picture.width - width, middle - width / 2)));
  const y = Math.max(0, Math.min(picture.height - 1, rect.y - context));
  const bottom = Math.min(picture.height, rect.y + rect.height + context, y + highest);
  const part = crop(picture, { x, y, width, height: Math.max(1, bottom - y) });
  return {
    file: encodePng(part).toString('base64'),
    width,
    height: part.height,
    mark: { ...rect, x: rect.x - x, y: rect.y - y },
  };
}

function html(text: string): string {
  const names: Record<string, string> = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' };
  return visible(text).replace(/[&<>"]/g, (character) => `&${names[character]};`);
}

const code = (text: string) => `<code>${html(text)}</code>`;

/** The addresses of both sides, so that a page can be opened. Undefined where there is none to open. */
export interface Sides {
  readonly before: { readonly name: string; readonly site: URL | undefined };
  readonly after: { readonly name: string; readonly site: URL | undefined };
}

/** Gathers the pictures of the changes, the same change on many pages once, and writes them as one page. */
export class Report {
  readonly #cases = new Map<string, Map<string, Case>>();
  readonly #left = new Map<string, number>();
  readonly #veil: Veil;
  #bytes = 0;

  constructor(veil: Veil) {
    this.#veil = veil;
  }

  add({ path, look, outcome }: Result): void {
    if (outcome.kind !== 'compared' || !outcome.pictures || !look) {
      return;
    }
    const { before, after } = outcome.pictures;
    for (const change of outcome.changes) {
      this.#addChange(change, path, look, before, after);
    }
  }

  #addChange(change: NamedChange, path: string, look: Look, before: Picture, after: Picture): void {
    const key = `${change.kind}\n${change.element}`;
    const cases = this.#cases.get(key) ?? new Map<string, Case>();
    this.#cases.set(key, cases);
    const sum = createHash('sha256').update(JSON.stringify(look));
    for (const [picture, rect] of [
      [before, change.before],
      [after, change.after],
    ] as const) {
      sum.update(`${rect.width}x${rect.height} `).update(crop(picture, rect).pixels);
    }
    const signature = sum.digest('hex');
    const known = cases.get(signature);
    if (known) {
      known.paths.add(path);
      return;
    }
    if (cases.size >= mostCases || this.#bytes > mostBytes) {
      this.#left.set(key, (this.#left.get(key) ?? 0) + 1);
      return;
    }
    const [one, other] = [cutOut(before, change.before), cutOut(after, change.after)];
    this.#bytes += one.file.length + other.file.length;
    const cutOff = Math.max(change.before.height, change.after.height) + context > highest;
    cases.set(signature, { look, before: one, after: other, cutOff, paths: new Set([path]) });
  }

  /** Writes the report as one file that needs nothing else. */
  async write(file: string, summary: Summary, settings: Settings, sides: Sides): Promise<void> {
    const target = resolve(file);
    await checkPlace(file);
    const partial = join(dirname(target), `.${basename(target)}.partial-${process.pid}`);
    try {
      const page = this.#cover(await this.#page(summary, settings, sides));
      await writeFile(partial, page, { mode: 0o600 });
      await rename(partial, target);
    } catch (error) {
      await rm(partial, { force: true });
      throw new ReportError(`${visible(file)} cannot be written`, { cause: error });
    }
  }

  /** Takes the secrets out of the whole page. The pictures and the style are not text of a site. */
  #cover(page: string): string {
    return page
      .split(/(<style>[\s\S]*?<\/style>|base64,[^"]*)/)
      .map((part, at) => (at % 2 === 0 ? this.#veil.text(part) : part))
      .join('');
  }

  /** Whether a report of an earlier run is in this place, which would be wrong now. */
  static async isThere(file: string): Promise<boolean> {
    const old = await readFile(resolve(file), 'utf8').catch(() => '');
    return old.slice(0, 1000).includes(generator);
  }

  async #page(summary: Summary, settings: Settings, sides: Sides): Promise<string> {
    const style = await readStyle();
    const allowed = `'sha256-${hash('sha256', style, 'base64')}'`;
    const policy = `default-src 'none'; img-src data:; style-src ${allowed}; base-uri 'none'; form-action 'none'`;
    const found = [...summary.differences.values()];
    const changes = found.map((difference, at) => {
      const key = `${difference.what}\n${difference.element}`;
      const cases = [...(this.#cases.get(key)?.values() ?? [])];
      const paths = new Set(difference.places.map(({ path }) => path));
      const body =
        cases.length > 0
          ? `<div class="cases">${cases.map((one, index) => oneCase(one, index === 0, sides)).join('')}</div>`
          : `<div class="cases places">${places(paths, sides)}</div>`;
      const left = this.#left.get(key) ?? 0;
      const more = left > 0 ? `<p class="much">${count(left, 'more picture')} left out</p>` : '';
      return `<section class="change" id="change-${at + 1}">${heading(difference)}${body}${more}</section>`;
    });
    const title =
      found.length === 0
        ? summary.pictures === 0
          ? 'Nothing was compared'
          : 'No differences'
        : count(found.length, 'difference');
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
${generator}
<meta name="viewport" content="width=device-width">
<meta name="referrer" content="no-referrer">
<title>${title}, lookdrift</title>
<style>${style}</style>
</head>
<body>
<header class="head">
<h1>${title}</h1>
<dl class="sides">
<dt>Before</dt><dd>${code(sides.before.name)}</dd>
<dt>After</dt><dd>${code(sides.after.name)}</dd>
<dt>Compared</dt><dd>${count(summary.pages.size, 'page')}, ${count(summary.pictures, 'picture')}</dd>
<dt>Looks</dt><dd>${[settings.browsers, settings.widths, settings.schemes].map((list) => list.join(', ')).join(' / ')}</dd>
</dl>
</header>
${found.length > 0 ? views : ''}
<div class="frame">
${found.length > 0 ? index(found) : ''}
<main class="changes">
${changes.join('\n')}
${notes(summary, settings)}
</main>
</div>
</body>
</html>
`;
  }
}

const views = `<form class="view" aria-label="View"><fieldset><legend>View</legend>
<label><input type="radio" name="view" id="both" checked>Side by side</label>
<label><input type="radio" name="view" id="before">Before</label>
<label><input type="radio" name="view" id="after">After</label>
<label><input type="checkbox" id="marks" checked>Marks</label>
</fieldset></form>`;

async function readStyle(): Promise<string> {
  const files = ['tokens.css', 'report.css'].map((name) =>
    readFile(new URL(`../report/${name}`, import.meta.url), 'utf8'),
  );
  return (await Promise.all(files)).join('\n');
}

type Found = Summary['differences'] extends Map<string, infer T> ? T : never;

function heading({ what, element }: Found): string {
  const name = element === '' ? html(what) : code(element);
  const kind = element === '' ? '' : `<p class="what">${html(what)}</p>`;
  return `<div><h2>${name}</h2>${kind}</div>`;
}

function index(found: readonly Found[]): string {
  const items = found.map(({ what, element, places: seen }, at) => {
    const pages = count(new Set(seen.map(({ path }) => path)).size, 'page');
    const name = element === '' ? html(what) : code(element);
    const kind = element === '' ? pages : `${html(what)}, ${pages}`;
    return `<li><a href="#change-${at + 1}">${name}<small>${kind}</small></a></li>`;
  });
  return `<nav class="index" aria-label="Differences"><ol>${items.join('\n')}</ol></nav>`;
}

function places(paths: ReadonlySet<string>, sides: Sides): string {
  const items = [...paths].map((path) => {
    const links = (['before', 'after'] as const).map((side) => {
      const { site } = sides[side];
      const address = site && addressIn(path, site);
      const label = `${side} ${path}`;
      return address
        ? `<a href="${html(address.href)}" aria-label="${html(label)}">${side}</a>`
        : '';
    });
    return `<li>${code(path)}${links.join('')}</li>`;
  });
  return `<ul>${items.join('\n')}</ul>`;
}

function figure(name: 'Before' | 'After', { file, width, height, mark }: Cut): string {
  const shape = `x="${mark.x}" y="${mark.y}" width="${mark.width}" height="${mark.height}"`;
  return `<figure class="${name.toLowerCase()}"><h3>${name}</h3><div class="picture"><img src="data:image/png;base64,${file}" width="${width}" height="${height}" alt="${name}"><svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><rect class="halo" ${shape}/><rect class="mark" ${shape}/></svg></div></figure>`;
}

function oneCase(one: Case, open: boolean, sides: Sides): string {
  const { browser, width, scheme } = one.look;
  const { mark } = one.after;
  const size = mark.height > 0 ? mark : one.before.mark;
  const cutOff = one.cutOff ? ', the picture is cut off' : '';
  return `<details${open ? ' open' : ''}><summary>${browser} ${width} ${scheme}<span class="much">${count(one.paths.size, 'page')}, ${size.width} by ${size.height} pixels${cutOff}</span></summary>
<div class="pair">${figure('Before', one.before)}${figure('After', one.after)}</div>
<div class="places">${places(one.paths, sides)}</div></details>`;
}

function notes(summary: Summary, settings: Settings): string {
  if (summary.unchecked.size === 0) {
    return '';
  }
  const items = [...summary.unchecked.values()].map((one) => {
    const { what, where } = describeNote(one, settings);
    const looked = where === '' ? '' : `<br>${html(where)}`;
    return `<dt>${html(what)}</dt><dd>${[...one.paths].map(code).join(', ')}${looked}</dd>`;
  });
  return `<section class="change" id="notes"><h2>Notes</h2><dl class="notes">${items.join('\n')}</dl></section>`;
}
