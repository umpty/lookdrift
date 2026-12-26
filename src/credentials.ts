import { readFile, stat } from 'node:fs/promises';
import { visible } from './address.ts';
import { UsageError } from './options.ts';
import type { Credentials } from './take.ts';

/** The credentials of every site, by its origin. */
export type Keyring = ReadonlyMap<string, Credentials>;

const variable = 'LOOKDRIFT_CREDENTIALS';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCookies(value: unknown, where: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!isRecord(value)) {
    throw new UsageError(`${where}: cookies is an object of names and values`);
  }
  for (const [name, content] of Object.entries(value)) {
    const fits = typeof content === 'string' && /^[\x21-\x3a\x3c-\x7e]*$/.test(content);
    if (!/^[\w!#$%&'*+.^`|~-]+$/.test(name) || !fits) {
      throw new UsageError(`${where}: a cookie has a name or value that no browser sends`);
    }
    cookies[name] = content;
  }
  return cookies;
}

/** Reads credentials. What is wrong is named by its place and never by its content. */
export function parseKeyring(text: string, from: string): Keyring {
  let content: unknown;
  try {
    content = JSON.parse(text);
  } catch (error) {
    // The message of the parser quotes the text, so it stays out of this one.
    throw new UsageError(`${from} is not valid JSON`, { cause: error });
  }
  if (!isRecord(content)) {
    throw new UsageError(`${from} has to be an object with the addresses of sites as names`);
  }
  const keyring = new Map<string, Credentials>();
  for (const [index, [address, entry]] of Object.entries(content).entries()) {
    const where = `${from}, site ${index + 1}`;
    const url = URL.parse(address);
    const bare = url && /^https?:$/.test(url.protocol) && url.username + url.password === '';
    if (!bare || url.pathname !== '/' || url.search !== '') {
      throw new UsageError(`${where}: the name is not an address such as https://example.com`);
    }
    if (!isRecord(entry)) {
      throw new UsageError(`${where}: it has to be an object with user, password and cookies`);
    }
    const { user, password, cookies, ...others } = entry;
    if (Object.keys(others).length > 0) {
      throw new UsageError(`${where}: only user, password and cookies are known`);
    }
    const both = typeof user === 'string' && typeof password === 'string';
    if (!both && (user !== undefined || password !== undefined)) {
      throw new UsageError(`${where}: user and password belong together and are text`);
    }
    keyring.set(url.origin, {
      ...(both && { user: { name: user, password } }),
      cookies: cookies === undefined ? {} : parseCookies(cookies, where),
    });
  }
  return keyring;
}

/** Takes the credentials from a file that only its owner can read, or else from the environment. */
export async function readKeyring(
  file: string | undefined,
  environment: Readonly<Record<string, string | undefined>>,
): Promise<Keyring> {
  if (file === undefined) {
    const text = environment[variable];
    return text ? parseKeyring(text, variable) : new Map();
  }
  const name = visible(file);
  let mode: number;
  let text: string;
  try {
    mode = (await stat(file)).mode;
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new UsageError(`${name} cannot be read`, { cause: error });
  }
  if (process.platform !== 'win32' && (mode & 0o077) !== 0) {
    throw new UsageError(`${name} can be read by others. Make it readable by its owner only`);
  }
  return parseKeyring(text, name);
}

/** Takes every secret out of a text. */
export function redact(text: string, credentials: Credentials | undefined): string {
  const { user, cookies = {} } = credentials ?? {};
  const secrets = [user?.password, ...Object.values(cookies)].filter((secret) => secret);
  return secrets.reduce<string>((clean, secret) => clean.replaceAll(secret ?? '', '***'), text);
}
