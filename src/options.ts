import { parseArgs } from 'node:util';
import { type BrowserName, browserNames, type Scheme, type Settings, schemes } from './settings.ts';

/** The call is wrong. The message says what is. */
export class UsageError extends Error {}

export type Colour = 'always' | 'never' | 'auto';

/** What decides how pictures are taken. Undefined where the user gave nothing. */
export interface Chosen {
  readonly browsers?: readonly BrowserName[];
  readonly widths?: readonly number[];
  readonly schemes?: readonly Scheme[];
  readonly locale?: string;
  readonly hide?: readonly string[];
  readonly notices?: boolean;
}

export interface Shared {
  readonly chosen: Chosen;
  readonly pages: readonly string[];
  readonly exclude: readonly string[];
  readonly most: number;
  /** Whether the user chose that number, so that stopping there is what was asked for. */
  readonly isMostChosen: boolean;
  readonly base: string;
  /** Undefined when the user left it to the program. */
  readonly jobs: number | undefined;
  readonly ignoreRobots: boolean;
  readonly credentials?: string;
  readonly quiet: boolean;
  readonly colour: Colour;
}

export type Command =
  | { readonly kind: 'help'; readonly about: Topic | undefined }
  | { readonly kind: 'version' }
  | { readonly kind: 'setup'; readonly browsers: readonly BrowserName[]; readonly system: boolean }
  | {
      readonly kind: 'compare';
      readonly before: string;
      readonly after: string;
      /** Undefined when the user named no file. */
      readonly report: string | undefined;
      /** Whether a report may be written at all. */
      readonly writes: boolean;
      readonly json: boolean;
      readonly shared: Shared;
    }
  | {
      readonly kind: 'take';
      readonly source: string;
      readonly snapshot: string;
      readonly replace: boolean;
      readonly shared: Shared;
    };

const topics = ['compare', 'take', 'setup'] as const;
export type Topic = (typeof topics)[number];

const taking = {
  browsers: { type: 'string' },
  widths: { type: 'string' },
  schemes: { type: 'string' },
  page: { type: 'string', multiple: true },
  exclude: { type: 'string', multiple: true },
  'max-pages': { type: 'string' },
  hide: { type: 'string', multiple: true },
  'show-notices': { type: 'boolean' },
  locale: { type: 'string' },
  base: { type: 'string' },
  credentials: { type: 'string' },
  'ignore-robots': { type: 'boolean' },
  jobs: { type: 'string' },
  quiet: { type: 'boolean', short: 'q' },
  color: { type: 'string' },
} as const;
const everywhere = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
} as const;

const colours = ['always', 'never', 'auto'] as const;

function oneOf<T extends string>(value: string, known: readonly T[], option: string): T {
  const found = known.find((name) => name === value);
  if (found === undefined) {
    throw new UsageError(`--${option} takes ${known.join(', ')}, not '${value}'`);
  }
  return found;
}

function list<T extends string>(value: string, known: readonly T[], option: string): T[] {
  const chosen = value.split(',').map((name) => oneOf(name.trim(), known, option));
  return known.filter((name) => chosen.includes(name));
}

function number(value: string, option: string, least: number, most: number): number {
  const found = /^\d{1,9}$/.test(value.trim()) ? Number(value) : Number.NaN;
  if (!(found >= least && found <= most)) {
    throw new UsageError(`--${option} takes a number from ${least} to ${most}, not '${value}'`);
  }
  return found;
}

function widths(value: string): number[] {
  const found = value.split(',').map((width) => number(width, 'widths', 200, 4000));
  return [...new Set(found)].sort((one, other) => one - other);
}

function locale(value: string): string {
  try {
    return Intl.getCanonicalLocales(value)[0] ?? value;
  } catch (error) {
    throw new UsageError(`--locale takes a language such as nl-NL, not '${value}'`, {
      cause: error,
    });
  }
}

function base(value: string): string {
  const path = `/${value.replace(/^\/+|\/+$/g, '')}/`.replace('//', '/');
  if (!/^\/[\w./~-]*$/.test(path) || path.includes('..')) {
    throw new UsageError(`--base takes a path such as /docs/, not '${value}'`);
  }
  return path;
}

type Values = ReturnType<typeof readTaking>['values'];

function readTaking(args: string[]) {
  return parseArgs({ args, options: { ...everywhere, ...taking }, allowPositionals: true });
}

function toShared(values: Values): Shared {
  const pages = (values.page ?? []).map((path) => {
    if (!path.startsWith('/')) {
      throw new UsageError(`--page takes a path that starts with a slash, not '${path}'`);
    }
    return path.split('#', 1)[0] ?? path;
  });
  return {
    chosen: {
      ...(values.browsers !== undefined && {
        browsers: list(values.browsers, browserNames, 'browsers'),
      }),
      ...(values.widths !== undefined && { widths: widths(values.widths) }),
      ...(values.schemes !== undefined && { schemes: list(values.schemes, schemes, 'schemes') }),
      ...(values.locale !== undefined && { locale: locale(values.locale) }),
      ...(values.hide !== undefined && { hide: values.hide }),
      ...(values['show-notices'] !== undefined && { notices: values['show-notices'] }),
    },
    pages,
    exclude: values.exclude ?? [],
    most: number(values['max-pages'] ?? '100', 'max-pages', 1, 100_000),
    isMostChosen: values['max-pages'] !== undefined,
    base: base(values.base ?? '/'),
    jobs: values.jobs === undefined ? undefined : number(values.jobs, 'jobs', 1, 16),
    ignoreRobots: values['ignore-robots'] ?? false,
    ...(values.credentials !== undefined && { credentials: values.credentials }),
    quiet: values.quiet ?? false,
    colour: oneOf(values.color ?? 'auto', colours, 'color'),
  };
}

function named(positionals: string[], names: readonly string[]): string[] {
  const missing = names[positionals.length];
  if (missing !== undefined) {
    throw new UsageError(`<${missing}> is missing`);
  }
  if (positionals.length > names.length) {
    throw new UsageError(`Unexpected argument '${positionals[names.length]}'`);
  }
  if (positionals.includes('')) {
    throw new UsageError('An argument is empty');
  }
  return positionals;
}

/** Reads the arguments. Throws a UsageError when they make no sense. */
export function parseCommand(args: string[]): Command {
  const [topic, ...rest] = args;
  const about = topics.find((name) => name === topic);
  if (topic === undefined) {
    throw new UsageError('A command is missing: compare, take or setup');
  }
  if (!about) {
    return parseGeneral(args);
  }
  if (rest.slice(0, rest.includes('--') ? rest.indexOf('--') : undefined).some(isHelp)) {
    return { kind: 'help', about };
  }
  try {
    return parseTopic(about, rest);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new UsageError(error.message, { cause: error });
    }
    throw error;
  }
}

function isHelp(argument: string): boolean {
  return argument === '--help' || argument === '-h';
}

function parseGeneral(args: string[]): Command {
  const [first = '', second] = args;
  if (args.some(isHelp)) {
    return { kind: 'help', about: undefined };
  }
  if (first === 'help') {
    return { kind: 'help', about: topics.find((name) => name === second) };
  }
  if (args.includes('--version')) {
    return { kind: 'version' };
  }
  const what = first.startsWith('-') ? 'option' : 'command';
  throw new UsageError(`Unknown ${what} '${first}'. The commands are compare, take and setup`);
}

function parseTopic(topic: Topic, args: string[]): Command {
  if (topic === 'setup') {
    const options = {
      ...everywhere,
      browsers: { type: 'string' },
      'with-deps': { type: 'boolean' },
    } as const;
    const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
    named(positionals, []);
    if (values.version) {
      return { kind: 'version' };
    }
    const browsers = list(values.browsers ?? browserNames.join(), browserNames, 'browsers');
    return { kind: 'setup', browsers, system: values['with-deps'] ?? false };
  }
  if (topic === 'compare') {
    const options = {
      ...everywhere,
      ...taking,
      report: { type: 'string' },
      'no-report': { type: 'boolean' },
      json: { type: 'boolean' },
    } as const;
    const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
    if (values.version) {
      return { kind: 'version' };
    }
    const [before = '', after = ''] = named(positionals, ['before', 'after']);
    if (values.report === '') {
      throw new UsageError('--report takes the name of a file');
    }
    if (values.report !== undefined && values['no-report']) {
      throw new UsageError('--report and --no-report do not go together');
    }
    return {
      kind: 'compare',
      before,
      after,
      report: values.report,
      writes: values['no-report'] !== true,
      json: values.json ?? false,
      shared: toShared(values),
    };
  }
  const options = { ...everywhere, ...taking, replace: { type: 'boolean' } } as const;
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
  if (values.version) {
    return { kind: 'version' };
  }
  const [source = '', snapshot = ''] = named(positionals, ['source', 'snapshot']);
  return {
    kind: 'take',
    source,
    snapshot,
    replace: values.replace ?? false,
    shared: toShared(values),
  };
}

export function toSettings(chosen: Chosen, time: number): Settings {
  return {
    browsers: chosen.browsers ?? browserNames,
    widths: chosen.widths ?? [390, 820, 1440],
    schemes: chosen.schemes ?? schemes,
    locale: chosen.locale ?? 'en-US',
    hide: chosen.hide ?? [],
    notices: chosen.notices ?? false,
    time,
  };
}
