import { once } from 'node:events';
import { type IncomingMessage, request as plainRequest } from 'node:http';
import { request as safeRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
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

function headersFor(
  address: URL,
  site: URL,
  credentials: Credentials | undefined,
): Record<string, string> {
  const headers = { 'user-agent': `${program} (+https://github.com/umpty/lookdrift)` };
  if (!credentials || address.origin !== site.origin) {
    return headers;
  }
  const { user, cookies } = credentials;
  const both = user && Buffer.from(`${user.name}:${user.password}`).toString('base64');
  const pairs = Object.entries(cookies).map(([name, value]) => `${name}=${value}`);
  return {
    ...headers,
    ...(both !== undefined && { authorization: `Basic ${both}` }),
    ...(pairs.length > 0 && { cookie: pairs.join('; ') }),
  };
}

/** Development servers often listen on one of the two addresses of this machine only, and the system may name the other. */
const lookupHere: LookupFunction = (_, options, callback) => {
  const both = [
    { address: '127.0.0.1', family: 4 },
    { address: '::1', family: 6 },
  ];
  if (options.all) {
    callback(null, both);
  } else {
    callback(null, '127.0.0.1', 4);
  }
};

async function request(address: URL, headers: Record<string, string>): Promise<IncomingMessage> {
  const send = address.protocol === 'https:' ? safeRequest : plainRequest;
  const isHere = /(^|\.)localhost$/.test(address.hostname);
  const outgoing = send(address, {
    headers,
    signal: AbortSignal.timeout(patience),
    ...(isHere && { lookup: lookupHere, autoSelectFamily: true }),
  });
  outgoing.end();
  const [response]: IncomingMessage[] = await once(outgoing, 'response');
  if (!response) {
    throw new Error('no response');
  }
  return response;
}

async function read(response: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of response) {
    const bytes = Buffer.from(part);
    size += bytes.length;
    if (size > largest) {
      break;
    }
    parts.push(bytes);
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
      const response = await request(at, headersFor(at, site, credentials));
      const { statusCode: status = 0 } = response;
      const next = response.headers.location;
      const target = next === undefined ? undefined : URL.parse(next, at);
      if (status < 300 || status >= 400 || !target || !/^https?:$/.test(target.protocol)) {
        return { status, address: at, body: (await read(response)).toString() };
      }
      response.destroy();
      at = target;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';
      const problem = nobody[code];
      if (problem && at.origin === site.origin) {
        throw new NobodyThere(`${site.origin} ${problem}`, { cause: error });
      }
      return undefined;
    }
  }
  return undefined;
}
