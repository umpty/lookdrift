import type { Credentials } from './take.ts';

const shortest = 6;
/** A part of a secret that is this long is known as one. */
const piece = 12;
const cover = '***';
/** Words of this program itself. They never come from a site. */
const own = new Set([
  ...['format', 'kind', 'state', 'browser', 'scheme', 'browsers', 'schemes'],
  ...['locale', 'hide'],
]);
const names: Record<string, string> = {
  '&': 'amp',
  '<': 'lt',
  '>': 'gt',
  '"': 'quot',
  "'": 'apos',
};
const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
const hex = (value: number, length: number) => value.toString(16).padStart(length, '0');

/** Matches a character as it is, and as addresses, HTML and JSON write it. Addresses may do so twice. */
function anyForm(character: string): string {
  const code = character.codePointAt(0) ?? 0;
  const percent = [...Buffer.from(character)].map((byte) => `%(?:25)*${hex(byte, 2)}`).join('');
  const units = [...Array(character.length).keys()]
    .map((at) => `\\\\u${hex(character.charCodeAt(at), 4)}`)
    .join('');
  const forms = [`\\\\*${literal(character)}`, percent, units, `\\\\u\\{0*${code.toString(16)}\\}`];
  const entity = [`#0*${code}`, `#x0*${code.toString(16)}`, names[character] ?? ''];
  forms.push(`&(?:amp;)*(?:${entity.filter((name) => name !== '').join('|')});`);
  if (character === ' ') {
    forms.push('\\+');
  }
  return `(?:${forms.join('|')})`;
}

/**
 * What is the same in base64 wherever the text stands in a longer one, in both alphabets.
 */
function inBase64(text: string): string[] {
  return [0, 1, 2].flatMap((before) => {
    const bytes = Buffer.concat([Buffer.alloc(before), Buffer.from(text)]);
    const first = Math.ceil((before * 8) / 6);
    const core = bytes.toString('base64').slice(first, Math.floor((bytes.length * 8) / 6));
    return [...new Set([core, core.replaceAll('+', '-').replaceAll('/', '_')])];
  });
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export interface Stream {
  write(text: string): unknown;
  readonly isTTY?: boolean;
}

/** A stream that no secret goes into. */
export interface Output {
  readonly isTTY: boolean;
  write(text: string): void;
  /** Writes a value as one line of JSON. */
  json(value: unknown): void;
}

/** Takes the secrets of the user out of everything that is written. All output goes through it. */
export class Veil {
  readonly #secrets = new Set<string>();
  readonly #pieces = new Set<string>();
  #pattern: RegExp | undefined;
  /** The secrets that are so short that they would be found everywhere, by name. */
  readonly short = new Set<string>();

  learn({ user, cookies }: Credentials): void {
    const values = new Map(
      Object.entries(cookies).map(([name, value]) => [`the cookie ${name}`, value]),
    );
    if (user) {
      values.set('the password', user.password);
      this.#secrets.add(Buffer.from(`${user.name}:${user.password}`).toString('base64'));
    }
    for (const [name, value] of values) {
      if (value.length < shortest) {
        this.short.add(name);
      } else {
        this.#secrets.add(value).add(decoded(value));
      }
    }
    const longestFirst = [...this.#secrets].sort((one, other) => other.length - one.length);
    const ways = longestFirst.flatMap((secret) => [secret, ...inBase64(secret)]);
    const forms = ways.map((way) => [...way].map(anyForm).join(''));
    this.#pattern = forms.length > 0 ? new RegExp(forms.join('|'), 'gi') : undefined;
    for (const text of [...ways, ...longestFirst.map(encodeURIComponent)]) {
      for (let at = 0; at + piece <= text.length; at++) {
        this.#pieces.add(text.slice(at, at + piece));
      }
    }
  }

  /** A text without secrets, and without a long part of one. */
  text(text: string): string {
    const whole = this.#pattern ? text.replace(this.#pattern, cover) : text;
    let clean = '';
    let from = 0;
    for (let at = 0; this.#pieces.size > 0 && at + piece <= whole.length; at++) {
      if (this.#pieces.has(whole.slice(at, at + piece))) {
        // Parts that overlap or follow each other are one.
        clean += at > from || clean === '' ? `${whole.slice(from, at)}${cover}` : '';
        from = Math.max(from, at + piece);
      }
    }
    return clean + whole.slice(from);
  }

  hides(text: string): boolean {
    return this.text(text) !== text;
  }

  /** The JSON of a value, without secrets in what can come from a site. */
  json(value: unknown, space?: number): string {
    return JSON.stringify(this.#clean(value, ''), undefined, space);
  }

  #clean(value: unknown, key: string): unknown {
    if (typeof value === 'string') {
      return own.has(key) ? value : this.text(value);
    }
    if (Array.isArray(value)) {
      return value.map((one) => this.#clean(one, key));
    }
    if (typeof value === 'object' && value !== null) {
      const entries = Object.entries(value).map(([name, one]) => [name, this.#clean(one, name)]);
      return Object.fromEntries(entries);
    }
    return value;
  }

  over(stream: Stream): Output {
    return {
      isTTY: stream.isTTY === true,
      write: (text) => {
        stream.write(this.text(text));
      },
      json: (value) => {
        stream.write(`${this.json(value)}\n`);
      },
    };
  }
}
