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
  // What is in a closed part of a page can be named and looked at in this way.
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function open(settings) {
    return attach.call(this, { ...settings, mode: 'open' });
  };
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

/** The name of a frame, and where its content begins in it. */
export function innerPlace(frame: Node): { name: string; x: number; y: number } {
  if (!(frame instanceof Element)) {
    return { name: '', x: 0, y: 0 };
  }
  const { paddingLeft, paddingTop } = getComputedStyle(frame);
  const own = frame.id || frame.classList[0] || '';
  return {
    name: own === '' ? frame.localName : `${frame.localName}${frame.id ? '#' : '.'}${own}`,
    x: frame.clientLeft + Number.parseFloat(paddingLeft),
    y: frame.clientTop + Number.parseFloat(paddingTop),
  };
}

/** An element that scrolls and holds more than it shows. All in pixels of the page. */
export interface Area {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** How far it is scrolled, and how much there is in all. */
  readonly top: number;
  readonly whole: number;
  readonly isWider: boolean;
  /** Whether all of the element itself can be seen, so that a picture shows what is in it. */
  readonly open: boolean;
}

/** Finds the elements that scroll inside a page or a frame, also in open shadow trees. */
export function scrollers(): Element[] {
  const found: Element[] = [];
  const root = document.scrollingElement ?? document.documentElement;
  const look = (tree: ParentNode) => {
    for (const element of tree.querySelectorAll('*')) {
      if (element.shadowRoot) {
        look(element.shadowRoot);
      }
      const { clientWidth, clientHeight, scrollWidth, scrollHeight } = element;
      const more = scrollHeight > clientHeight + 1 || scrollWidth > clientWidth + 1;
      if (!more || clientWidth < 8 || clientHeight < 8 || element === root) {
        continue;
      }
      const { overflowX, overflowY } = getComputedStyle(element);
      const down = scrollHeight > clientHeight + 1 && /auto|scroll/.test(overflowY);
      const side = scrollWidth > clientWidth + 1 && /auto|scroll/.test(overflowX);
      if ((down || side) && element !== document.body) {
        found.push(element);
      }
    }
  };
  look(document);
  const isFrame = window !== window.top;
  const { clientWidth, clientHeight, scrollWidth, scrollHeight } = root;
  if (isFrame && (scrollHeight > clientHeight + 1 || scrollWidth > clientWidth + 1)) {
    found.push(root);
  }
  return found.filter((element) =>
    element.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
  );
}

/** Tells where an area is, and scrolls it when `top` is given. Undefined when it is gone. */
export function area({
  areas,
  at,
  top,
}: {
  areas: Element[];
  at: number;
  top?: number;
}): Area | undefined {
  const element = areas[at];
  if (!element?.isConnected) {
    return undefined;
  }
  const isRoot = element === document.scrollingElement;
  if (top !== undefined) {
    if (element instanceof HTMLElement) {
      element.style.setProperty('scroll-snap-type', 'none', 'important');
    }
    element.scrollTo({ top, behavior: 'instant' });
  }
  const { clientWidth, clientHeight, clientLeft, clientTop, scrollWidth, scrollHeight } = element;
  const { left, top: high } = element.getBoundingClientRect();
  const x = isRoot ? 0 : left + clientLeft + window.scrollX;
  const y = isRoot ? 0 : high + clientTop + window.scrollY;
  const { overflowX, overflowY } = getComputedStyle(element);
  const scrolls = (overflow: string) => isRoot || /auto|scroll/.test(overflow);
  let open = true;
  let outer = element.parentElement;
  while (outer && outer !== document.body && outer !== document.documentElement) {
    if (getComputedStyle(outer).overflowY !== 'visible' && !isRoot) {
      const { top: from, bottom } = outer.getBoundingClientRect();
      open &&= high >= from - 1 && high + clientHeight <= bottom + 1;
    }
    outer = outer.parentElement;
  }
  const own = element.id || element.classList[0] || '';
  const kind = element.localName;
  return {
    name: own === '' ? kind : `${kind}${element.id ? '#' : '.'}${own}`,
    x,
    y,
    width: clientWidth,
    height: clientHeight,
    top: Math.round(element.scrollTop),
    whole: scrolls(overflowY) ? scrollHeight : clientHeight,
    isWider: scrolls(overflowX) && scrollWidth > clientWidth + 1,
    open,
  };
}

/**
 * Moves a page up or down from where it was at first. Tells where the things are that did not go
 * along, such as what is fixed to the window, as `[x, y, width, height]`. Undefined when there is
 * something of which nobody can tell where it is.
 */
export function nudge(by: number): [number, number, number, number][] | undefined {
  const root = document.documentElement;
  const known = root.getAttribute('data-lookdrift');
  const margin = known ?? getComputedStyle(root).marginTop;
  root.setAttribute('data-lookdrift', margin);
  const move = (far: number) => {
    root.style.setProperty('margin-top', `${Number.parseFloat(margin) + far}px`, 'important');
  };
  const all: Element[] = [];
  const look = (tree: ParentNode) => {
    for (const element of tree.querySelectorAll('*')) {
      all.push(element);
      if (element.shadowRoot) {
        look(element.shadowRoot);
      }
    }
  };
  look(document);
  const isVisible = (element: Element) =>
    element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const still: [number, number, number, number][] = [];
  for (const element of all) {
    for (const part of ['::before', '::after']) {
      const style = getComputedStyle(element, part);
      const isThere = style.content !== 'none' && style.content !== 'normal';
      const isSeen = style.opacity !== '0' && style.visibility === 'visible';
      if (style.position === 'fixed' && isThere && isSeen && isVisible(element)) {
        const { left, top, width, height } = style;
        const [x = 0, y = 0, wide = 0, high = 0] = [left, top, width, height].map(
          Number.parseFloat,
        );
        if (Number.isNaN(x + y + wide + high)) {
          return undefined;
        }
        still.push([x, y, wide, high]);
      }
    }
  }
  move(0);
  const before = all.map((element) => element.getBoundingClientRect());
  if (getComputedStyle(root).position === 'static') {
    // What is placed in the page from its top then goes along.
    root.style.setProperty('position', 'relative', 'important');
  }
  move(by);
  const own = new Set(['CANVAS', 'IFRAME', 'IMG', 'INPUT', 'SVG', 'TEXTAREA', 'VIDEO']);
  all.forEach((element, at) => {
    const old = before[at];
    const moved = element.getBoundingClientRect().top - (old?.top ?? 0);
    if (!old || old.width === 0 || old.height === 0 || Math.abs(moved - by) < 0.05) {
      return;
    }
    const style = getComputedStyle(element);
    if (!isVisible(element)) {
      return;
    }
    const isSeen =
      own.has(element.tagName.toUpperCase()) ||
      style.backgroundImage !== 'none' ||
      !/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor) ||
      [style.borderTopWidth, style.borderBottomWidth, style.borderLeftWidth].join('') !==
        '0px0px0px' ||
      style.boxShadow !== 'none' ||
      ['::before', '::after'].some((part) => {
        return !['none', 'normal'].includes(getComputedStyle(element, part).content);
      }) ||
      [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim() !== '',
      );
    const isBeside = old.right <= 0 || old.left >= root.clientWidth;
    if (isSeen && !isBeside) {
      still.push([old.left + window.scrollX, old.top + window.scrollY, old.width, old.height]);
    }
  });
  return still;
}

/** Where the hidden part of an area is drawn, below the page. */
export interface Strip {
  readonly at: number;
  readonly top: number;
  /** How much of it is drawn. */
  readonly height: number;
}

/**
 * Where every element is, so that a change can be named. An element in the hidden part of an area is
 * where that part is drawn.
 */
export function elements({
  areas,
  most,
  strips,
}: {
  areas: Element[];
  most: number;
  strips: readonly Strip[];
}): Box[] {
  const found: Box[] = [];
  const exact = (length: number) => Math.round(length * 1000) / 1000;
  const sum = (text: string) => {
    let value = 0;
    for (let at = 0; at < text.length; at++) {
      value = (Math.imul(value, 31) + text.charCodeAt(at)) | 0;
    }
    return value;
  };
  const known = new Map(areas.map((area, at) => [area, strips.find((one) => one.at === at)]));
  const parentOf = (element: Element) => {
    const { parentElement, parentNode } = element;
    return parentElement ?? (parentNode instanceof ShadowRoot ? parentNode.host : undefined);
  };
  /** The parts of an element that are drawn, as a top and a height. */
  const shown = (element: Element, top: number, height: number): [number, number][] => {
    let outer = parentOf(element);
    while (outer && !known.has(outer)) {
      outer = parentOf(outer);
    }
    if (!outer) {
      return [[top, height]];
    }
    const { clientTop, clientHeight, scrollTop } = outer;
    const start = outer.getBoundingClientRect().top + clientTop + window.scrollY;
    const strip = known.get(outer);
    const [from, until] = [top - start + scrollTop, top - start + scrollTop + height];
    const end = scrollTop + clientHeight;
    const ranges = [
      { first: scrollTop, last: end, move: start - scrollTop },
      ...(strip ? [{ first: 0, last: scrollTop, move: strip.top }] : []),
      ...(strip
        ? [{ first: end, last: strip.height + clientHeight, move: strip.top - clientHeight }]
        : []),
    ];
    return ranges.flatMap(({ first, last, move }): [number, number][] => {
      const [one, other] = [Math.max(from, first), Math.min(until, last)];
      return other - one > 0.5 ? [[one + move, other - one]] : [];
    });
  };
  const look = (tree: ParentNode, selector: string) => {
    for (const element of tree.querySelectorAll(selector)) {
      if (found.length >= most) {
        return;
      }
      const { left, top, width, height } = element.getBoundingClientRect();
      if (width < 1 || height < 1 || element.parentElement?.closest('svg')) {
        if (element.shadowRoot) {
          look(element.shadowRoot, '*');
        }
        continue;
      }
      const kind = element.localName.slice(0, 40);
      const own = (element.id || element.classList[0] || '').slice(0, 10_000);
      const name = own === '' ? kind : `${kind}${element.id ? '#' : '.'}${own}`;
      const texts = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
      const drawing = element.localName === 'svg' ? element.innerHTML : '';
      const picture = element instanceof HTMLImageElement ? element.currentSrc : drawing;
      const style = getComputedStyle(element);
      const paint = [
        ...[style.color, style.backgroundColor, style.backgroundImage, style.borderColor],
        ...[style.borderStyle, style.boxShadow, style.opacity, style.fontFamily, style.fontWeight],
        ...[style.textDecoration, style.visibility, style.transform, style.filter],
      ];
      // The same file has another address on the other side.
      const content = sum(
        [...texts.map((node) => node.nodeValue), picture, ...paint]
          .join('\n')
          .replaceAll(`${location.origin}/`, '/'),
      );
      for (const [y, tall] of shown(element, top + window.scrollY, height)) {
        found.push([
          exact(left + window.scrollX),
          exact(y),
          exact(width),
          exact(tall),
          name,
          content,
        ]);
      }
      if (element.shadowRoot) {
        look(element.shadowRoot, '*');
      }
    }
  };
  look(document, 'body *');
  return found;
}
