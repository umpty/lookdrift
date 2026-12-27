import { createReadStream } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { extname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream';

const types: Record<string, string> = {
  '.avif': 'image/avif',
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.htm': 'text/html; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.mjs': 'text/javascript; charset=utf-8',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
};
const skipped = new Set(['node_modules']);

export interface Server {
  readonly address: URL;
  close(): Promise<void>;
}

/** Finds the real file for a path the way a host for static sites does. Undefined when there is none inside the folder. */
async function find(folder: string, path: string): Promise<string | undefined> {
  const names = path.endsWith('/') ? [`${path}index.html`] : [path, `${path}.html`];
  for (const name of names) {
    try {
      const file = await realpath(join(folder, name));
      if (file.startsWith(folder + sep) && (await stat(file)).isFile()) {
        return file;
      }
    } catch {
      // The next name may exist.
    }
  }
  return undefined;
}

async function isFolder(folder: string, path: string): Promise<boolean> {
  return (await find(folder, `${path}/`)) !== undefined;
}

function send(response: ServerResponse, status: number, file: string): void {
  const type = types[extname(file).toLowerCase()] ?? 'application/octet-stream';
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  // With `pipe` the file would stay open when a browser breaks off what it asked for.
  pipeline(createReadStream(file), response, () => undefined);
}

/** Serves a folder on this machine only, under `base`, until it is closed. */
export async function serve(directory: string, base: string): Promise<Server> {
  const folder = await realpath(directory);
  const server = createServer((request, response) => {
    answer(folder, base, request.url ?? '/', response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const bound = server.address();
  const port = bound && typeof bound === 'object' ? bound.port : 0;
  return {
    address: new URL(`http://127.0.0.1:${port}${base}`),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

async function answer(
  folder: string,
  base: string,
  url: string,
  response: ServerResponse,
): Promise<void> {
  let path: string;
  try {
    path = decodeURIComponent(url.split(/[?#]/, 1)[0] ?? '');
  } catch {
    path = '';
  }
  const inside = path.startsWith(base) && !path.includes('\0') ? path.slice(base.length - 1) : '';
  const file = inside && (await find(folder, inside));
  if (file) {
    send(response, 200, file);
  } else if (inside && !inside.endsWith('/') && (await isFolder(folder, inside))) {
    const name = inside.slice(inside.lastIndexOf('/') + 1);
    response.writeHead(301, { location: `./${encodeURIComponent(name)}/` }).end();
  } else {
    const missing = await find(folder, '/404.html');
    if (missing) {
      send(response, 404, missing);
    } else {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    }
  }
}

/**
 * The paths of all pages in a folder, sorted, each as a visitor would ask for it. Links are followed
 * inside the folder, after everything else, and each folder is read once.
 */
export async function listPages(directory: string): Promise<string[]> {
  const folder = await realpath(directory);
  const found: string[] = [];
  const read = new Set<string>();
  const walk = async (inside: string): Promise<void> => {
    const real = await realpath(inside);
    if (read.has(real) || !`${real}${sep}`.startsWith(folder + sep)) {
      return;
    }
    read.add(real);
    const entries = await readdir(inside, { withFileTypes: true });
    entries.sort(
      (one, other) =>
        Number(one.isSymbolicLink()) - Number(other.isSymbolicLink()) ||
        (one.name < other.name ? -1 : 1),
    );
    for (const entry of entries) {
      if (entry.name.startsWith('.') || skipped.has(entry.name)) {
        continue;
      }
      const full = join(inside, entry.name);
      const kind = entry.isSymbolicLink() ? await stat(full).catch(() => entry) : entry;
      if (kind.isDirectory()) {
        await walk(full);
      } else if (kind.isFile() && /\.html?$/i.test(entry.name)) {
        const path = relative(folder, full).split(sep).join('/');
        found.push(`/${encodeURI(path).replace(/[?#]/g, encodeURIComponent)}`);
      }
    }
  };
  await walk(folder);
  return found.map((path) => path.replace(/\/index\.html$/, '/')).sort();
}
