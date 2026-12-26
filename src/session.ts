import { comparePage, type Outcome } from './comparison.ts';
import { type LeftOut, leaveOut } from './pages.ts';
import { type Look, looks, type Settings } from './settings.ts';
import type { Side, Visit } from './side.ts';

export interface Result {
  readonly path: string;
  /** Undefined when the outcome is about the page and not about one of its pictures. */
  readonly look?: Look;
  readonly outcome: Outcome;
}

export interface Plan {
  readonly before: Side;
  readonly after: Side;
  readonly paths: readonly string[];
  readonly settings: Settings;
  readonly most: number;
  readonly jobs: number;
  /** Whether a page can be left out in the dark because it has no dark look. */
  readonly sameInDark: (look: Look) => boolean;
  /** The pages that a page leads to, when links are followed. */
  readonly next: (visits: readonly [Visit, Visit]) => readonly string[];
}

export interface Progress {
  readonly done: number;
  readonly known: number;
}

const retryAfter = 2000;
const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

/** Tries once more when something went wrong. */
export async function visitTwice(side: Side, path: string, look: Look): Promise<Visit> {
  const visit = await side.visit(path, look);
  if (visit.kind !== 'failed' || side.patience === 0) {
    return visit;
  }
  await pause(retryAfter);
  return side.again(path, look, 0);
}

/** Works through a list that may grow while it is worked through. */
export async function eachPage(
  jobs: number,
  paths: string[],
  work: (path: string) => Promise<void>,
): Promise<void> {
  let next = 0;
  const running = new Set<Promise<void>>();
  while (next < paths.length || running.size > 0) {
    const path = paths[next];
    if (path !== undefined && running.size < jobs) {
      next++;
      const job = work(path).finally(() => running.delete(job));
      job.catch(() => undefined);
      running.add(job);
    } else {
      await Promise.race(running);
    }
  }
}

/** Takes and compares every page in every look. Each result is handed over as soon as it is there. */
export async function compareSites(
  plan: Plan,
  leftOut: LeftOut,
  hand: (result: Result, progress: Progress) => Promise<void>,
): Promise<string[]> {
  const { before, after, settings, most, jobs } = plan;
  const known = new Set<string>();
  const paths: string[] = [];
  const learn = (path: string) => {
    if (!known.has(path)) {
      known.add(path);
      if (paths.length < most) {
        paths.push(path);
      } else {
        leaveOut(leftOut, `not visited, over the limit of ${most} pages`, path);
      }
    }
  };
  plan.paths.forEach(learn);
  let done = 0;
  await eachPage(jobs, paths, async (path) => {
    for (const [index, look] of looks(settings).entries()) {
      if (look.scheme === 'dark' && settings.schemes.includes('light') && plan.sameInDark(look)) {
        continue;
      }
      const visits = await Promise.all([
        visitTwice(before, path, look),
        visitTwice(after, path, look),
      ]);
      if (index === 0) {
        plan.next(visits).forEach(learn);
      }
      const outcome = await comparePage(before, after, path, look, visits);
      const aboutPage = outcome.kind !== 'compared' && index === 0;
      await hand({ path, outcome, ...(!aboutPage && { look }) }, { done, known: paths.length });
      if (aboutPage) {
        break;
      }
    }
    done++;
  });
  return paths;
}
