export interface Sitemap {
  /** The addresses of pages, or in an index those of other sitemaps. */
  readonly kind: 'pages' | 'index';
  readonly addresses: readonly string[];
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const cdata = '<![CDATA[';

function plain(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith(cdata) && trimmed.endsWith(']]>')) {
    return trimmed.slice(cdata.length, -3).trim();
  }
  return trimmed.replace(
    /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,4}));/gi,
    (all, ten, sixteen, name) => {
      if (name) {
        return entities[name] ?? all;
      }
      const code = ten ? Number(ten) : Number.parseInt(sixteen, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    },
  );
}

/** What stands between two marks, each time they are there. */
function* between(text: string, open: string, close: string): Generator<[number, number]> {
  for (let start = text.indexOf(open); start >= 0; start = text.indexOf(open, start)) {
    const end = text.indexOf(close, start + open.length);
    if (end < 0) {
      return;
    }
    yield [start, end];
    start = end + close.length;
  }
}

function withoutComments(text: string): string {
  const parts: string[] = [];
  let at = 0;
  for (const [start, end] of between(text, '<!--', '-->')) {
    parts.push(text.slice(at, start));
    at = end + '-->'.length;
  }
  parts.push(text.slice(at));
  return parts.join('');
}

/** Reads a sitemap in XML, or as plain text with an address on each line. Undefined when it is neither. */
export function parseSitemap(text: string): Sitemap | undefined {
  const body = withoutComments(text.replace(/^\uFEFF/, ''));
  const [, prefix = '', root] = /<(\w{1,20}:)?(urlset|sitemapindex)[\s>]/.exec(body) ?? [];
  if (root) {
    const addresses = Array.from(
      between(body, `<${prefix}loc`, `</${prefix}loc`),
      ([start, end]) => {
        const content = body.slice(start, end);
        return plain(content.slice(content.indexOf('>') + 1));
      },
    );
    return { kind: root === 'urlset' ? 'pages' : 'index', addresses };
  }
  const lines = body.split(/\s+/).filter((line) => line !== '');
  const listed = lines.length > 0 && lines.every((line) => /^https?:\/\//.test(line));
  return listed ? { kind: 'pages', addresses: lines } : undefined;
}
