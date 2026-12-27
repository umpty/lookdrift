import { rmSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { run } from '../src/run.ts';

export async function temporary(test: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'lookdrift-test-'));
  test.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

/** Writes the files of a site into a new folder and returns its path. */
export async function folder(test: TestContext, files: Record<string, string>): Promise<string> {
  const directory = await temporary(test);
  for (const [name, content] of Object.entries(files)) {
    const file = join(directory, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return directory;
}

export function page(body: string, style = ''): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Test</title><style>
body { margin: 0; font: 16px/24px sans-serif; } ${style}</style><body>${body}</body></html>`;
}

export function paragraphs(count: number): string {
  return Array.from({ length: count }, (_, at) => `<p id="p${at}">Paragraph ${at}</p>`).join('');
}

/** Runs a site on this machine until the end of the test and returns its address. */
export async function site(test: TestContext, listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  test.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const bound = server.address();
  return `http://127.0.0.1:${bound && typeof bound === 'object' ? bound.port : 0}/`;
}

/** The same site under another name, because a site is not compared with itself. */
export function alias(address: string): string {
  return address.replace('127.0.0.1', 'other.localhost');
}

export interface Ran {
  readonly status: number;
  readonly out: string;
  readonly err: string;
}

/** Runs the program in this process. */
export async function lookdrift(
  args: readonly string[],
  environment: Record<string, string> = {},
): Promise<Ran> {
  let [out, err] = ['', ''];
  const all = [...args];
  if (args[0] === 'compare' && !args.some((one) => /^--(no-)?report$/.test(one))) {
    const directory = await mkdtemp(join(tmpdir(), 'lookdrift-test-'));
    all.push('--report', join(directory, 'report.html'));
    process.once('exit', () => rmSync(directory, { recursive: true, force: true }));
  }
  const status = await run(all, {
    out: { write: (text) => (out += text) },
    err: { write: (text) => (err += text) },
    environment,
    cleanup: new Set(),
  });
  return { status, out, err };
}

export const quick = ['--browsers', 'chromium', '--widths', '800', '--schemes', 'light'];

export function results(out: string): Record<string, unknown>[] {
  return out
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const value: unknown = JSON.parse(line);
      return typeof value === 'object' && value !== null ? { ...value } : {};
    });
}

/** The first letters of a font that Firefox draws on Windows are smoothed in another way. */
export async function warmUp(address: string): Promise<void> {
  await lookdrift([
    'compare',
    '--browsers',
    'firefox',
    '--widths',
    '390',
    '--schemes',
    'light',
    address,
    address,
  ]);
}
