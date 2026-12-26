interface Rule {
  readonly allow: boolean;
  readonly pattern: string;
}

export interface Robots {
  readonly rules: readonly Rule[];
  readonly delay: number;
  readonly sitemaps: readonly string[];
}

const longestDelay = 10;
const mostRules = 5000;

export const everything: Robots = { rules: [], delay: 0, sitemaps: [] };

/** Whether a path fits a pattern in which * stands for anything and $ at the end for the end. */
export function fits(pattern: string, path: string): boolean {
  const ends = pattern.endsWith('$');
  const parts = (ends ? pattern.slice(0, -1) : pattern).split('*');
  const first = parts.shift() ?? '';
  const last = ends ? parts.pop() : undefined;
  if (!path.startsWith(first)) {
    return false;
  }
  let at = first.length;
  for (const part of parts) {
    const found = path.indexOf(part, at);
    if (found < 0) {
      return false;
    }
    at = found + part.length;
  }
  if (last !== undefined) {
    return path.length - last.length >= at && path.endsWith(last);
  }
  return !ends || at === path.length;
}

/** Reads a robots.txt for the given program. Its own group counts, or else the group for everybody. */
export function parseRobots(text: string, program: string): Robots {
  const groups: { agents: string[]; rules: Rule[]; delay: number }[] = [];
  const sitemaps: string[] = [];
  let inRules = true;
  for (const line of text.split(/\r\n|\r|\n/).slice(0, mostRules)) {
    const [field = '', ...rest] = (line.split('#', 1)[0] ?? '').split(':');
    const name = field.trim().toLowerCase();
    const value = rest.join(':').trim();
    if (name === 'user-agent') {
      if (inRules) {
        groups.push({ agents: [], rules: [], delay: 0 });
        inRules = false;
      }
      groups.at(-1)?.agents.push(value.toLowerCase());
    } else if (name === 'sitemap') {
      sitemaps.push(value);
    } else if (name === 'allow' || name === 'disallow' || name === 'crawl-delay') {
      inRules = true;
      const group = groups.at(-1);
      if (group && name === 'crawl-delay') {
        const delay = Number(value);
        group.delay = delay > 0 ? Math.min(delay, longestDelay) : 0;
      } else if (group && value !== '') {
        group.rules.push({ allow: name === 'allow', pattern: value });
      }
    }
  }
  const own = groups.filter(({ agents }) => agents.includes(program));
  const chosen = own.length > 0 ? own : groups.filter(({ agents }) => agents.includes('*'));
  return {
    rules: chosen.flatMap(({ rules }) => rules),
    delay: Math.max(0, ...chosen.map(({ delay }) => delay)),
    sitemaps,
  };
}

/** Whether a path, with its query, may be visited. The longest rule that fits decides. */
export function mayVisit({ rules }: Robots, path: string): boolean {
  let best: Rule | undefined;
  for (const rule of rules) {
    const longer = !best || rule.pattern.length > best.pattern.length;
    const kinder = best && rule.pattern.length === best.pattern.length && rule.allow;
    if ((longer || kinder) && fits(rule.pattern, path)) {
      best = rule;
    }
  }
  return best?.allow ?? true;
}
