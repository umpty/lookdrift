import { gunzipSync } from 'node:zlib';
import type { Credentials } from './take.ts';

export interface Answer {
  readonly status: number;
  readonly address: URL;
  readonly body: string;
}

const mostRedirects = 5;
const largest = 50_000_000;
const patience = 20_000;

/** The way this program names itself when it reads robots.txt and sitemaps. */
export const program = 'lookdrift';

function headersFor(address: URL, site: URL, credentials: Credentials | undefined): Headers {
  const headers = new Headers({ 'user-agent': `${program} (+https://github.com/umpty/lookdrift)` });
  if (credentials && address.origin === site.origin) {
    const { user, cookies } = credentials;
    const pairs = Object.entries(cookies).map(([name, value]) => `${name}=${value}`);
    if (user) {
      const both = Buffer.from(`${user.name}:${user.password}`).toString('base64');
      headers.set('authorization', `Basic ${both}`);
    }
    if (pairs.length > 0) {
      headers.set('cookie', pairs.join('; '));
    }
  }
  return headers;
}

async function read(response: Response): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > largest) {
      break;
    }
    parts.push(part);
  }
  const body = Buffer.concat(parts);
  const packed = body[0] === 0x1f && body[1] === 0x8b;
  return packed ? gunzipSync(body, { maxOutputLength: largest }) : body;
}

/** Nothing answers at an address, and nothing will answer a browser either. */
export class NobodyThere extends Error {}

const nobody: Record<string, string> = {
  ECONNREFUSED: 'refuses the connection. Is it running?',
  ENOTFOUND: 'does not exist',
};

function codeOf(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && 'code' in cause ? String(cause.code) : '';
}

/**
 * Fetches a text of a site. Undefined when there is no useful answer. Credentials stay with the
 * site, also after a redirect. Throws NobodyThere when the site is not there at all.
 */
export async function ask(
  address: URL,
  site: URL,
  credentials?: Credentials,
): Promise<Answer | undefined> {
  let at = address;
  for (let hop = 0; hop <= mostRedirects; hop++) {
    try {
      const response = await fetch(at, {
        redirect: 'manual',
        headers: headersFor(at, site, credentials),
        signal: AbortSignal.timeout(patience),
      });
      const next = response.headers.get('location');
      const target = next === null ? undefined : URL.parse(next, at);
      if (response.status < 300 || response.status >= 400 || !target) {
        return { status: response.status, address: at, body: (await read(response)).toString() };
      }
      await response.body?.cancel();
      at = target;
    } catch (error) {
      const problem = nobody[codeOf(error)];
      if (problem && at.origin === site.origin) {
        throw new NobodyThere(`${site.origin} ${problem}`, { cause: error });
      }
      return undefined;
    }
  }
  return undefined;
}
