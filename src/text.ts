import { visible } from './address.ts';
import { count } from './count.ts';
import type { Colour } from './options.ts';
import { type Look, looks, type Settings } from './settings.ts';
import type { Difference, Summary, Unchecked } from './summary.ts';

const listed = 3;

export function useColour(
  colour: Colour,
  terminal: boolean,
  environment: Readonly<Record<string, string | undefined>>,
): boolean {
  if (colour !== 'auto') {
    return colour === 'always';
  }
  return terminal && !environment['NO_COLOR'] && environment['TERM'] !== 'dumb';
}

function some(paths: Iterable<string>): string {
  const all = [...paths].map(visible);
  const rest = all.length - listed;
  return rest > 0 ? `${all.slice(0, listed).join('  ')}  and ${rest} more` : all.join('  ');
}

/** Says in which looks something was seen, as short as it can. */
export function where(seen: readonly Look[], settings: Settings): string {
  const keys = new Set(seen.map(({ browser, width, scheme }) => `${browser} ${width} ${scheme}`));
  if (keys.size > 1 && keys.size === looks(settings).length) {
    return 'in every browser and width';
  }
  const browsers = settings.browsers.filter((name) => seen.some(({ browser }) => browser === name));
  const widths = settings.widths.filter((one) => seen.some(({ width }) => width === one));
  const schemes = settings.schemes.filter((one) => seen.some(({ scheme }) => scheme === one));
  const parts = [browsers.join(', '), widths.join(', '), schemes.join(', ')];
  return parts.join(' / ');
}

function difference(
  { what, element, places }: Difference,
  settings: Settings,
  bold: Paint,
): string {
  const seen = places.flatMap(({ look }) => look ?? []);
  const paths = new Set(places.map(({ path }) => path));
  const lines = [`${bold(what)}  ${visible(element)}`.trimEnd(), `  ${some(paths)}`];
  if (seen.length > 0) {
    const sizes = new Set(places.flatMap(({ size }) => size ?? []));
    const [size] = sizes;
    lines.push(`  ${where(seen, settings)}, ${sizes.size > 1 ? 'such as ' : ''}${size}`);
  }
  return `${lines.join('\n')}\n`;
}

type Paint = (text: string) => string;

/** The result for people. */
export function describe(summary: Summary, settings: Settings, coloured: boolean): string {
  const bold: Paint = (text) => (coloured ? `\u001b[1m${text}\u001b[22m` : text);
  const found = [...summary.differences.values()];
  const parts = found.map((one) => `${difference(one, settings, bold)}\n`);
  const compared = `${count(summary.pages.size, 'page')}, ${count(summary.pictures, 'picture')}`;
  if (summary.pictures === 0 && found.length === 0) {
    return 'Nothing was compared\n';
  }
  const outcome =
    found.length === 0
      ? `No differences in what was compared: ${compared}`
      : `${count(found.length, 'difference')} on ${summary.differing.size} of ${compared}`;
  return `${parts.join('')}${outcome}\n`;
}

/** What was not compared, with its place, and the looks when it was not in all of them. */
export function describeNote({ what, looks: seen, sizes }: Unchecked, settings: Settings): Note {
  const [size] = sizes;
  const place = size === undefined ? '' : `, ${sizes.size > 1 ? 'such as ' : ''}${size}`;
  const keys = new Set(seen.map(({ browser, width, scheme }) => `${browser} ${width} ${scheme}`));
  const isPart = keys.size > 0 && (size !== undefined || keys.size < looks(settings).length);
  return { what: `${what}${place}`, where: isPart ? where(seen, settings) : '' };
}

interface Note {
  readonly what: string;
  readonly where: string;
}

/** What was not compared, or not in full. */
export function describeUnchecked(summary: Summary, settings: Settings): string {
  return [...summary.unchecked.values()]
    .map((one) => {
      const { what, where: looked } = describeNote(one, settings);
      const end = looked === '' ? '' : ` (${looked})`;
      return `note: ${visible(what)}: ${some(one.paths)}${end}\n`;
    })
    .join('');
}
