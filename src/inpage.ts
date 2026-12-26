/// <reference lib="dom" />

/** An element as `[x, y, width, height, name, content]`, in the order of the document. `content` stands for its text or picture and its colours. */
export type Box = readonly [number, number, number, number, string, number];

export interface Link {
  readonly address: string;
  readonly acts: boolean;
}

/**
 * Makes chance and the finer clocks repeat themselves. The clock that stands still counts a few real
 * milliseconds in `performance.now` and in the moments of its frames, and drawings follow those.
 * A script that waits by asking for the time over and over would wait for ever, so each question
 * takes a little time.
 */
export function tame(): void {
  let seed = 0x2f6e2b1;
  Math.random = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0;
    return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
  };
  const perMillisecond = 2000;
  const still = Date.now;
  const start = still();
  let [last, asked] = [start, 0];
  const passed = () => {
    const now = still();
    asked = now === last ? asked + 1 : 0;
    last = now;
    return now - start + asked / perMillisecond;
  };
  performance.now = passed;
  Date.now = () => start + Math.floor(passed());
  window.Date = new Proxy(Date, {
    construct: (target, values, self) =>
      Reflect.construct(target, values.length === 0 ? [Date.now()] : values, self),
  });
  window.requestAnimationFrame = (draw) => window.setTimeout(() => draw(performance.now()), 16);
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
}

/** Loads the pictures and frames that wait until they come into view. */
export function hurry(): void {
  for (const element of document.querySelectorAll('img[loading="lazy"], iframe[loading="lazy"]')) {
    element.setAttribute('loading', 'eager');
  }
}

/**
 * Waits until the browser has drawn once more. An observer still tells the truth while the clock of
 * the page stands still, and it comes after the observers of the page itself.
 */
export async function frame(): Promise<void> {
  await new Promise<void>((resolve) => {
    const observer = new IntersectionObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(document.documentElement);
  });
}

export function scrollDown(top: number): boolean {
  window.scrollTo({ top, behavior: 'instant' });
  const { scrollHeight, clientHeight } = document.scrollingElement ?? document.documentElement;
  return top + clientHeight < scrollHeight;
}

/** Waits for the fonts and pictures the page shows. */
export async function drawn(): Promise<void> {
  await document.fonts.ready;
  const pictures = [...document.images].filter((image) => image.currentSrc !== '');
  await Promise.allSettled(pictures.map((image) => image.decode()));
}

/** Stops what plays and puts the page at its start. */
export function rest(): void {
  for (const player of document.querySelectorAll('video, audio')) {
    if (player instanceof HTMLMediaElement) {
      player.pause();
    }
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

/** How much taller the window has to be to show all of the part that scrolls, when the page itself does not. */
export function hiddenHeight(): number {
  const page = document.scrollingElement ?? document.documentElement;
  if (page.scrollHeight > window.innerHeight + 1) {
    return 0;
  }
  let most = 0;
  for (const element of document.querySelectorAll('body, body *')) {
    const { clientWidth, clientHeight, scrollHeight } = element;
    const large = clientWidth * 2 > window.innerWidth && clientHeight * 2 > window.innerHeight;
    if (large && scrollHeight - clientHeight > most) {
      const scrolls = /auto|scroll/.test(getComputedStyle(element).overflowY);
      most = scrolls ? scrollHeight - clientHeight : most;
    }
  }
  return most;
}

/** Names the notices that can be seen now. */
export function seen(notices: Record<string, string>): string[] {
  return Object.entries(notices)
    .filter(([, selector]) =>
      [...document.querySelectorAll(selector)].some((element) => {
        const { width, height } = element.getBoundingClientRect();
        const inside = element.shadowRoot !== null || element.childElementCount > 0;
        return (width > 0 && height > 0) || inside;
      }),
    )
    .map(([name]) => name);
}

/** Takes elements out of the page. Returns the selectors that found one, and those that are not CSS. */
export function hide(selectors: readonly string[]): { found: string[]; wrong: string[] } {
  const found: string[] = [];
  const wrong: string[] = [];
  for (const selector of selectors) {
    try {
      const elements = document.querySelectorAll<HTMLElement | SVGElement>(selector);
      for (const element of elements) {
        element.style.setProperty('display', 'none', 'important');
      }
      if (elements.length > 0) {
        found.push(selector);
      }
    } catch {
      wrong.push(selector);
    }
  }
  return { found, wrong };
}

export function hasFilm(): boolean {
  return [...document.querySelectorAll('video')].some(({ clientWidth }) => clientWidth > 0);
}

export function hasText(): boolean {
  const all = document.createRange();
  all.selectNodeContents(document.documentElement);
  return [...all.getClientRects()].some(({ width, height }) => width > 0 && height > 0);
}

export function size(): { width: number; height: number } {
  const { scrollWidth, scrollHeight } = document.scrollingElement ?? document.documentElement;
  return { width: scrollWidth, height: Math.max(1, scrollHeight) };
}

export function links(): Link[] {
  return [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].map((anchor) => ({
    address: anchor.href.split('#', 1)[0] ?? '',
    acts: anchor.hasAttribute('download') || anchor.hasAttribute('data-method'),
  }));
}

/** Where every element is, so that a change can be named. */
export function elements(most: number): Box[] {
  const found: Box[] = [];
  const exact = (length: number) => Math.round(length * 100) / 100;
  const sum = (text: string) => {
    let value = 0;
    for (let at = 0; at < text.length; at++) {
      value = (Math.imul(value, 31) + text.charCodeAt(at)) | 0;
    }
    return value;
  };
  for (const element of document.querySelectorAll('body *')) {
    const { left, top, width, height } = element.getBoundingClientRect();
    if (width < 1 || height < 1 || element.parentElement?.closest('svg')) {
      continue;
    }
    const kind = element.localName.slice(0, 40);
    const own = element.id || element.classList[0] || '';
    const name = own === '' ? kind : `${kind}${element.id ? '#' : '.'}${own.slice(0, 60)}`;
    const texts = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
    const drawing = element.localName === 'svg' ? element.innerHTML : '';
    const picture = element instanceof HTMLImageElement ? element.currentSrc : drawing;
    const style = getComputedStyle(element);
    const paint = [
      ...[style.color, style.backgroundColor, style.backgroundImage, style.borderColor],
      ...[style.borderStyle, style.boxShadow, style.opacity, style.fontFamily, style.fontWeight],
      ...[style.textDecoration, style.visibility, style.transform, style.filter],
    ];
    found.push([
      exact(left + window.scrollX),
      exact(top + window.scrollY),
      exact(width),
      exact(height),
      name,
      sum([...texts.map((node) => node.nodeValue), picture, ...paint].join('\n')),
    ]);
    if (found.length >= most) {
      break;
    }
  }
  return found;
}
