import { hash } from 'node:crypto';
import type { Browsers } from './browsers.ts';
import { drawCard } from './card.ts';
import { nudgesTo } from './elements.ts';
import { type Named, nameAreas } from './naming.ts';
import { type LeftOut, leaveOut, overLimit } from './pages.ts';
import { decodePng, isEmpty } from './png.ts';
import { eachPage, visitTwice } from './session.ts';
import { looks, type Settings } from './settings.ts';
import { drift, type LiveSide, proofsOf, type Visit } from './side.ts';
import { type PageEntry, type PictureEntry, pictureName, type SnapshotWriter } from './snapshot.ts';

export interface TakePlan {
  readonly side: LiveSide;
  readonly browsers: Browsers;
  readonly settings: Settings;
  readonly paths: readonly string[];
  readonly most: number;
  readonly jobs: number;
  readonly next: (visit: Visit) => readonly string[];
}

interface Kept extends PictureEntry {
  readonly file: string;
  readonly unsteady: Named[];
}

/**
 * Takes the pictures of a site twice, the second time after everything was taken once. What
 * differs in between changes by itself and is remembered.
 */
export async function takeSite(
  plan: TakePlan,
  writer: SnapshotWriter,
  leftOut: LeftOut,
  progress: (done: number, known: number) => void,
): Promise<{ readonly pages: PageEntry[]; readonly cut: boolean }> {
  const { side, settings, most, jobs } = plan;
  const known = new Set<string>();
  const paths: string[] = [];
  let cut = false;
  const learn = (path: string) => {
    if (!known.has(path)) {
      known.add(path);
      if (paths.length < most) {
        paths.push(path);
      } else {
        cut = true;
        leaveOut(leftOut, overLimit(most), path);
      }
    }
  };
  plan.paths.forEach(learn);
  for (const browser of settings.browsers) {
    await writer.card(browser, await drawCard(plan.browsers, browser));
  }
  const entries = new Map<string, PageEntry>();
  const kept = new Map<string, Kept[]>();
  let done = 0;
  await eachPage(jobs, paths, async (path) => {
    const pictures: Kept[] = [];
    kept.set(path, pictures);
    const number = paths.indexOf(path) + 1;
    let isBlank = false;
    for (const [index, look] of looks(settings).entries()) {
      const visit = await visitTwice(side, path, look);
      if (index === 0) {
        plan.next(visit).forEach(learn);
      }
      if (visit.kind !== 'taken') {
        if (visit.kind === 'missing' && index === 0) {
          leaveOut(leftOut, 'not there', path);
          entries.set(path, { path, kind: 'missing' });
        } else {
          const { browser, width, scheme } = look;
          const place = index === 0 ? '' : `, in ${browser} ${width} ${scheme}`;
          const [kind, reason] =
            visit.kind === 'missing'
              ? (['failed', 'it is not there'] as const)
              : ([visit.kind, visit.reason] as const);
          entries.set(path, { path, kind, reason: `${reason}${place}` });
        }
        progress(++done, paths.length * 2);
        return;
      }
      const { file, unsteady, notes, leads, page, fills, isPartial } = visit.taken;
      isBlank ||= isEmpty(file);
      await writer.picture(pictureName(number, look), visit.taken);
      pictures.push({
        look,
        page,
        fills,
        isPartial,
        file: hash('sha256', file),
        unsteady: [...unsteady],
        notes,
        ...(leads !== undefined && { leads }),
      });
    }
    const blank = { path, kind: 'failed', reason: 'there is nothing to see' } as const;
    entries.set(path, isBlank ? blank : { path, kind: 'taken', number, pictures: [] });
    progress(++done, paths.length * 2);
  });
  const second = side.afresh();
  await eachPage(jobs, [...paths], async (path) => {
    const number = paths.indexOf(path) + 1;
    for (const one of entries.get(path)?.kind === 'taken' ? (kept.get(path) ?? []) : []) {
      const first = await writer.read(pictureName(number, one.look));
      const nudge = nudgesTo(first.elements, one.look.browser);
      const visit = await second.visit(path, one.look, nudge);
      if (visit.kind === 'taken' && hash('sha256', visit.taken.file) !== one.file) {
        const { file, elements, page, fills } = visit.taken;
        const old = {
          picture: decodePng(first.file),
          elements: first.elements,
          page: one.page,
          fills: one.fills,
        };
        const now = { picture: decodePng(file), elements, page, fills };
        const moving = drift(old, now, proofsOf(visit.taken)).map(({ before }) => before);
        one.unsteady.push(...nameAreas(first.elements, moving));
      }
    }
    progress(++done, paths.length * 2);
  });
  const pages = paths.flatMap((path): PageEntry[] => {
    const entry = entries.get(path);
    const pictures = kept.get(path)?.map(({ file: _, ...picture }) => picture);
    return entry ? [entry.kind === 'taken' ? { ...entry, pictures: pictures ?? [] } : entry] : [];
  });
  return { pages, cut };
}
