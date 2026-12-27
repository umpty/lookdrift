import { readFile } from 'node:fs/promises';

interface Entry {
  readonly seed: number;
  readonly kind: string;
  readonly move: string;
  readonly browser: string;
  readonly isEqual: boolean;
  readonly isCompared: boolean;
  readonly found: readonly string[];
  readonly wrong: readonly string[];
}

function isEntry(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && 'seed' in value && 'wrong' in value;
}

const texts = await Promise.all(process.argv.slice(2).map((file) => readFile(file, 'utf8')));
const lines = texts.flatMap((text) => text.split('\n').filter((line) => line !== ''));
const entries = lines.map((line) => JSON.parse(line)).filter(isEntry);
const print = (text: string) => process.stdout.write(`${text}\n`);
print('| Where | Moves by | Made | Cannot be seen | Found | Missed | False without a change |');
print('|---|---|---|---|---|---|---|');
for (const kind of new Set(entries.map((entry) => entry.kind))) {
  for (const move of ['banner', 'advert']) {
    const own = entries.filter((entry) => entry.kind === kind && entry.move === move);
    const seen = own.filter(({ isEqual }) => !isEqual);
    const found = seen.filter((entry) => entry.found.length > 0);
    const wrong = own.filter((entry) => entry.wrong.length > 0);
    const [equal, missed] = [own.length - seen.length, seen.length - found.length];
    print(
      `| ${kind} | ${move} | ${own.length} | ${equal} | ${found.length} | ${missed} | ${wrong.length} |`,
    );
  }
}
for (const entry of entries) {
  const isMissed = !entry.isEqual && entry.found.length === 0;
  if (isMissed || entry.wrong.length > 0 || !entry.isCompared) {
    print(`<!-- ${isMissed ? 'missed' : 'false'} ${JSON.stringify(entry)} -->`);
  }
}
