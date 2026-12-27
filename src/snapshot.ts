import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { visible } from './address.ts';
import { type End, ends } from './compare.ts';
import type { Box } from './inpage.ts';
import type { Named } from './naming.ts';
import { type BrowserName, browserNames, type Look, type Settings, schemes } from './settings.ts';
import type { Side, Taken, Visit } from './side.ts';
import type { Veil } from './veil.ts';

const format = 'lookdrift snapshot';
const version = 1;
const manifestName = 'lookdrift.json';
const largestBoxes = 20_000_000;

export interface PictureEntry {
  readonly look: Look;
  readonly page: number;
  readonly end: End;
  readonly isPartial: boolean;
  readonly unsteady: readonly Named[];
  readonly notes: readonly string[];
  /** The path of the other page that was shown. */
  readonly leads?: string;
}

/** What a snapshot holds of a page. The number is in the names of its files. */
export type PageEntry =
  | {
      readonly path: string;
      readonly kind: 'taken';
      readonly number: number;
      readonly pictures: readonly PictureEntry[];
    }
  | { readonly path: string; readonly kind: 'elsewhere' | 'failed'; readonly reason: string }
  | { readonly path: string; readonly kind: 'missing' };

export interface Manifest {
  readonly source: string;
  readonly settings: Settings;
  /** Whether pages were left out because of the limit, so that an unknown page is not a new one. */
  readonly cut: boolean;
  /** Whether it was taken from a folder, where one file has several addresses. */
  readonly folder: boolean;
  /** The pages that were asked for by name. */
  readonly asked: readonly string[];
  readonly pages: readonly PageEntry[];
}

/** The snapshot cannot be used. */
export class SnapshotError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function damaged(): never {
  throw new SnapshotError('is damaged');
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : damaged();
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : damaged();
}

function whole(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : damaged();
}

function yes(value: unknown): boolean {
  return typeof value === 'boolean' ? value : damaged();
}

function listOf<T>(value: unknown, read: (item: unknown) => T): T[] {
  return Array.isArray(value) ? value.map(read) : damaged();
}

function oneOf<T extends string>(known: readonly T[]): (value: unknown) => T {
  return (value) => known.find((name) => name === value) ?? damaged();
}

function readSettings(value: unknown): Settings {
  const settings = record(value);
  return {
    browsers: listOf(settings['browsers'], oneOf(browserNames)),
    widths: listOf(settings['widths'], whole),
    schemes: listOf(settings['schemes'], oneOf(schemes)),
    locale: text(settings['locale']),
    hide: listOf(settings['hide'], text),
    notices: yes(settings['notices']),
    time: whole(settings['time']),
  };
}

function readArea(value: unknown): Named {
  const rect = record(value);
  return {
    x: whole(rect['x']),
    y: whole(rect['y']),
    width: whole(rect['width']),
    height: whole(rect['height']),
    element: text(rect['element']),
  };
}

function readPicture(value: unknown): PictureEntry {
  const picture = record(value);
  const look = record(picture['look']);
  return {
    look: {
      browser: oneOf(browserNames)(look['browser']),
      width: whole(look['width']),
      scheme: oneOf(schemes)(look['scheme']),
    },
    page: whole(picture['page']),
    end: oneOf(ends)(picture['end']),
    isPartial: yes(picture['isPartial']),
    unsteady: listOf(picture['unsteady'], readArea),
    notes: listOf(picture['notes'], text),
    ...(picture['leads'] !== undefined && { leads: text(picture['leads']) }),
  };
}

function readPage(value: unknown): PageEntry {
  const page = record(value);
  const path = text(page['path']);
  const kind = oneOf(['taken', 'elsewhere', 'failed', 'missing'] as const)(page['kind']);
  if (kind === 'missing') {
    return { path, kind };
  }
  if (kind !== 'taken') {
    return { path, kind, reason: text(page['reason']) };
  }
  return {
    path,
    kind,
    number: whole(page['number']),
    pictures: listOf(page['pictures'], readPicture),
  };
}

function parseManifest(content: string): Manifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    damaged();
  }
  const manifest = record(parsed);
  if (manifest['format'] !== format) {
    throw new SnapshotError('is not a snapshot of lookdrift');
  }
  if (manifest['version'] !== version) {
    throw new SnapshotError('was made by a newer version of lookdrift');
  }
  return {
    source: text(manifest['source']),
    settings: readSettings(manifest['settings']),
    cut: yes(manifest['cut']),
    folder: yes(manifest['folder']),
    asked: listOf(manifest['asked'], text),
    pages: listOf(manifest['pages'], readPage),
  };
}

function readBox(value: unknown): Box {
  const [x, y, width, height, name, content] = Array.isArray(value) ? value : damaged();
  const finite = (side: unknown) =>
    typeof side === 'number' && Number.isFinite(side) ? side : damaged();
  return [finite(x), finite(y), finite(width), finite(height), text(name), finite(content)];
}

function unpackBoxes(packed: Buffer): Box[] {
  const content = gunzipSync(packed, { maxOutputLength: largestBoxes }).toString();
  return listOf(JSON.parse(content), readBox);
}

export function pictureName(number: number, { browser, width, scheme }: Look): string {
  return `${`${number}`.padStart(4, '0')}-${browser}-${width}-${scheme}`;
}

function cardName(browser: BrowserName): string {
  return `card-${browser}.png`;
}

export async function isSnapshot(directory: string): Promise<boolean> {
  try {
    return (await lstat(join(directory, manifestName))).isFile();
  } catch {
    return false;
  }
}

/** The pictures of a site that were taken before. */
export class Snapshot implements Side {
  readonly patience = 0;
  readonly manifest: Manifest;
  readonly #directory: string;

  private constructor(directory: string, manifest: Manifest) {
    this.#directory = directory;
    this.manifest = manifest;
  }

  static async open(directory: string): Promise<Snapshot> {
    const name = visible(directory);
    try {
      const content = await readFile(join(directory, manifestName), 'utf8');
      return new Snapshot(directory, parseManifest(content));
    } catch (error) {
      const reason = error instanceof SnapshotError ? error.message : 'cannot be read';
      throw new SnapshotError(`${name} ${reason}`, { cause: error });
    }
  }

  card(browser: BrowserName): Promise<Buffer> {
    return this.#read(cardName(browser));
  }

  async #read(name: string): Promise<Buffer> {
    try {
      return await readFile(join(this.#directory, name));
    } catch (error) {
      throw new SnapshotError(`${visible(this.#directory)} misses ${name}`, { cause: error });
    }
  }

  async #boxes(name: string): Promise<Box[]> {
    const packed = await this.#read(`${name}.json.gz`);
    try {
      return unpackBoxes(packed);
    } catch (error) {
      throw new SnapshotError(`${visible(this.#directory)}: ${name}.json.gz is damaged`, {
        cause: error,
      });
    }
  }

  async visit(path: string, look: Look): Promise<Visit> {
    const page = this.manifest.pages.find((one) => one.path === path);
    if (!page || page.kind === 'missing') {
      return { kind: 'missing' };
    }
    if (page.kind !== 'taken') {
      return { kind: page.kind, reason: page.reason };
    }
    const picture = page.pictures.find(
      (one) =>
        one.look.browser === look.browser &&
        one.look.width === look.width &&
        one.look.scheme === look.scheme,
    );
    if (!picture) {
      return { kind: 'failed', reason: 'the snapshot has no picture of it' };
    }
    const { look: seen, ...rest } = picture;
    const name = pictureName(page.number, seen);
    const [file, elements] = await Promise.all([this.#read(`${name}.png`), this.#boxes(name)]);
    const taken = { ...rest, file, elements };
    return { kind: 'taken', links: [], taken };
  }

  again(path: string, look: Look): Promise<Visit> {
    return this.visit(path, look);
  }
}

/** Writes a snapshot next to its place and moves it there when it is complete. */
export class SnapshotWriter {
  readonly #target: string;
  readonly #partial: string;
  readonly #veil: Veil;

  private constructor(target: string, partial: string, veil: Veil) {
    this.#target = target;
    this.#partial = partial;
    this.#veil = veil;
  }

  static async start(target: string, replace: boolean, veil: Veil): Promise<SnapshotWriter> {
    const full = resolve(target);
    const name = visible(target);
    const there = await readdir(full).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return undefined;
      }
      throw new SnapshotError(`${name} is there and is not a folder`, { cause: error });
    });
    if (there && there.length > 0) {
      if (!(await isSnapshot(full))) {
        throw new SnapshotError(`${name} is there and is not a snapshot`);
      }
      if (!replace) {
        throw new SnapshotError(`${name} is there already. Give another name, or --replace`);
      }
    }
    try {
      await mkdir(dirname(full), { recursive: true });
      const partial = await mkdtemp(join(dirname(full), `.${basename(full)}.partial-`));
      return new SnapshotWriter(full, partial, veil);
    } catch (error) {
      throw new SnapshotError(`${name} cannot be made`, { cause: error });
    }
  }

  async card(browser: BrowserName, file: Buffer): Promise<void> {
    await writeFile(join(this.#partial, cardName(browser)), file);
  }

  async picture(name: string, taken: Taken): Promise<void> {
    await writeFile(join(this.#partial, `${name}.png`), taken.file);
    const boxes = gzipSync(this.#veil.json(taken.elements));
    await writeFile(join(this.#partial, `${name}.json.gz`), boxes);
  }

  async read(name: string): Promise<Pick<Taken, 'file' | 'elements'>> {
    const file = await readFile(join(this.#partial, `${name}.png`));
    const elements = unpackBoxes(await readFile(join(this.#partial, `${name}.json.gz`)));
    return { file, elements };
  }

  async finish(manifest: Manifest): Promise<void> {
    const content = `${this.#veil.json({ format, version, ...manifest }, 2)}\n`;
    await writeFile(join(this.#partial, manifestName), content);
    const old = `${this.#partial}-old`;
    const replaced = await rename(this.#target, old).then(
      () => true,
      () => false,
    );
    try {
      await rename(this.#partial, this.#target);
    } catch (error) {
      if (replaced) {
        await rename(old, this.#target);
      }
      throw error;
    }
    if (replaced) {
      await rm(old, { recursive: true });
    }
  }

  async abandon(): Promise<void> {
    await rm(this.#partial, { recursive: true, force: true });
  }
}
