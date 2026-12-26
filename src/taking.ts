import { hash } from 'node:crypto';
import type { Browsers } from './browsers.ts';
import { drawCard } from './card.ts';
import { type LeftOut, leaveOut } from './pages.ts';
import { decodePng } from './png.ts';
import type { Rect } from './rect.ts';
import { eachPage, visitTwice } from './session.ts';
import { looks, type Settings } from './settings.ts';
import { type LiveSide, rectsOf, type Visit } from './side.ts';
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
  readonly unsteady: Rect[];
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
        leaveOut(leftOut, `not visited, over the limit of ${most} pages`, path);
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
    for (const [index, look] of looks(settings).entries()) {
      const light = settings.schemes.includes('light');
      if (look.scheme === 'dark' && light && !side.mayHaveDark(look.browser)) {
        continue;
      }
      const visit = await visitTwice(side, path, look);
      if (index === 0) {
        plan.next(visit).forEach(learn);
      }
      if (visit.kind !== 'taken') {
        if (visit.kind === 'missing') {
          leaveOut(leftOut, 'not there', path);
        } else {
          entries.set(path, { path, kind: visit.kind, reason: visit.reason });
        }
        progress(++done, paths.length * 2);
        return;
      }
      const { file, unsteady, notes } = visit.taken;
      await writer.picture(pictureName(number, look), visit.taken);
      pictures.push({ look, file: hash('sha256', file), unsteady: [...unsteady], notes });
    }
    entries.set(path, { path, kind: 'taken', number, pictures: [] });
    progress(++done, paths.length * 2);
  });
  const second = side.afresh();
  await eachPage(jobs, [...paths], async (path) => {
    const number = paths.indexOf(path) + 1;
    for (const one of entries.get(path)?.kind === 'taken' ? (kept.get(path) ?? []) : []) {
      const visit = await second.visit(path, one.look);
      if (visit.kind === 'taken' && hash('sha256', visit.taken.file) !== one.file) {
        const first = await writer.read(pictureName(number, one.look));
        const { file, elements } = visit.taken;
        one.unsteady.push(
          ...rectsOf(decodePng(first.file), decodePng(file), first.elements, elements),
        );
      }
    }
    progress(++done, paths.length * 2);
  });
  const pages = paths.flatMap((path): PageEntry[] => {
    const entry = entries.get(path);
    const pictures = kept
      .get(path)
      ?.map(({ look, unsteady, notes }) => ({ look, unsteady, notes }));
    return entry ? [entry.kind === 'taken' ? { ...entry, pictures: pictures ?? [] } : entry] : [];
  });
  return { pages, cut };
}
