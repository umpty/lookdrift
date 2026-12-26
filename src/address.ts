/** Characters that move the cursor, colour the text or cannot be seen. */
const unsafe = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/gu;

/** Makes text from outside safe to show: what cannot be seen is written as its code. */
export function visible(text: string): string {
  return text.replace(unsafe, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return `\\u{${code.toString(16)}}`;
  });
}

const files =
  /\.(7z|avi|bz2|css|csv|dmg|docx?|epub|exe|gif|gz|ico|ics|jpe?g|js|json|m4a|mjs|mov|mp[34]|msi|og[agv]|pdf|png|pptx?|rar|rss|svg|tar|tgz|txt|vcf|wav|web[mp]|woff2?|xlsx?|xml|zip)$/i;
const acts = /\/((log|sign)[-_]?(out|off)|unsubscribe|delete|remove|destroy|cancel)(\.\w+)?(\/|$)/i;

export type Followed = 'page' | 'elsewhere' | 'file' | 'query' | 'acts';

/** Decides what a link on a page leads to. `site` is the address of the site and ends with a slash. */
export function judgeLink(address: string, site: URL): Followed {
  const url = URL.parse(address);
  if (!url || url.origin !== site.origin || !`${url.pathname}/`.startsWith(site.pathname)) {
    return 'elsewhere';
  }
  if (files.test(url.pathname)) {
    return 'file';
  }
  if (acts.test(decoded(url.pathname))) {
    return 'acts';
  }
  return url.search === '' ? 'page' : 'query';
}

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** The path of an address within a site, with its query. It starts with a slash. */
export function pathIn(url: URL, site: URL): string {
  return `/${url.pathname.slice(site.pathname.length)}${url.search}`;
}

/** The address of a path within a site. Undefined when it leads out of the site. */
export function addressIn(path: string, site: URL): URL | undefined {
  const url = URL.parse(`${site.origin}${site.pathname}${path.replace(/^\/+/, '')}`);
  const inside = url && url.origin === site.origin && `${url.pathname}/`.startsWith(site.pathname);
  return inside ? url : undefined;
}
