import type { Response, Route } from 'playwright-core';

interface Stored {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: Buffer;
}

const kept = new Set(['document', 'stylesheet', 'script', 'image', 'font', 'manifest']);
const dropped = new Set(['content-encoding', 'content-length', 'transfer-encoding']);
const largest = 20_000_000;

/**
 * Keeps the files of a site during a run, so that each is asked for once in each browser and not
 * once for every width.
 */
export class Cache {
  readonly #files = new Map<string, Stored>();
  readonly #room: number;
  #size = 0;
  #unread = false;

  constructor(room = 300_000_000) {
    this.#room = room;
  }

  /** Answers a request from the files that are kept. False when it is not there. */
  async answer(route: Route): Promise<boolean> {
    const request = route.request();
    const stored = request.method() === 'GET' ? this.#files.get(request.url()) : undefined;
    if (stored) {
      await route.fulfill(stored);
    }
    return stored !== undefined;
  }

  async keep(response: Response): Promise<void> {
    const request = response.request();
    const plain = request.method() === 'GET' && !request.redirectedFrom();
    if (response.status() !== 200 || !kept.has(request.resourceType())) {
      return;
    }
    if (this.#files.has(request.url())) {
      return;
    }
    const body = plain ? await response.body().catch(() => undefined) : undefined;
    if (!body || body.length > largest) {
      this.#unread = true;
      return;
    }
    const headers = Object.entries(await response.allHeaders());
    this.#files.set(request.url(), {
      status: 200,
      headers: Object.fromEntries(headers.filter(([name]) => !dropped.has(name))),
      body,
    });
    this.#size += body.length;
    for (const [address, { body: old }] of this.#files) {
      if (this.#size <= this.#room) {
        break;
      }
      this.#files.delete(address);
      this.#unread = true;
      this.#size -= old.length;
    }
  }

  /** Whether the site can look different in the dark: false only when every file was read and none speaks of it. */
  mayHaveDark(): boolean {
    return (
      this.#unread ||
      this.#files
        .values()
        .some(
          ({ body, headers }) =>
            body.includes('color-scheme') || /color-scheme/i.test(Object.values(headers).join()),
        )
    );
  }
}
