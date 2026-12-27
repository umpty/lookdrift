import { readFile } from 'node:fs/promises';
import { mutations } from './mutate.ts';

interface Entry {
  readonly address: string;
  readonly test: string;
  readonly kind: string;
  readonly browser: string;
  readonly width: number;
  readonly changes: number;
  /** The changes that are not the banner. */
  readonly beside: number;
  readonly banner: number;
  readonly unsteady: number;
  readonly changed: boolean;
  readonly reason: string;
}

function isEntry(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && 'test' in value && 'kind' in value;
}

const lines = (await Promise.all(process.argv.slice(2).map((file) => readFile(file, 'utf8'))))
  .join('\n')
  .split('\n')
  .filter((line) => line !== '');
const entries = lines.map((line) => JSON.parse(line)).filter(isEntry);
const same = entries.filter(({ test }) => test === 'same');
const compared = same.filter(({ kind }) => kind === 'compared');
const wrong = compared.filter(({ changes }) => changes > 0);
const unsteady = compared.filter((entry) => entry.unsteady > 0);
const pages = new Set(compared.map(({ address }) => address));
const print = (text: string) => process.stdout.write(`${text}\n`);
const place = ({ address, browser, width }: Entry) => `${address} ${browser} ${width}`;

print(`${pages.size} pages, ${compared.length} pictures taken twice and compared`);
print(`${wrong.length} with a false difference, ${unsteady.length} with a part taken out`);
for (const entry of wrong) {
  print(`- false: ${place(entry)}, ${entry.changes}`);
}
const failed = same.filter(({ kind }) => kind !== 'compared');
for (const text of new Set(
  failed.map((entry) => `${entry.address} ${entry.reason ?? entry.kind}`),
)) {
  print(`- not compared: ${text}`);
}
print(
  '\n| Change | Below a banner | Made | Found | Missed on a page that holds still | Other places |',
);
print('|---|---|---|---|---|---|');
for (const moves of [false, true]) {
  for (const kind of mutations) {
    const made = entries.filter(
      (entry) =>
        entry.test === kind &&
        entry.kind === 'compared' &&
        entry.changed &&
        entry.banner > 0 === moves,
    );
    if (made.length === 0) {
      continue;
    }
    const found = made.filter(({ beside }) => beside > 0);
    const missed = made.filter((entry) => entry.beside === 0 && entry.unsteady === 0);
    // One place is the change itself.
    const others = made.map(({ beside }) => Math.max(0, beside - (kind === 'none' ? 0 : 1)));
    const more = others.filter((count) => count > 0).length;
    const holds = kind === 'none' ? '' : missed.length;
    print(
      `| ${kind} | ${moves ? 'yes' : 'no'} | ${made.length} | ${found.length} | ${holds} | ${more} |`,
    );
    for (const entry of kind === 'none' ? found : missed) {
      print(`<!-- ${kind} ${moves}: ${place(entry)} ${entry.beside} -->`);
    }
  }
}
