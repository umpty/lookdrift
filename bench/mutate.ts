/// <reference lib="dom" />

export const mutations = ['none', 'pixel', 'colour', 'icon', 'wrap', 'shift'] as const;
export type Mutation = (typeof mutations)[number];

/**
 * Makes one small change to a page, at the same moment and place each time, below a banner when that
 * has a height. Leaves behind whether it did.
 */
export function mutate({ kind, banner }: { kind: Mutation; banner: number }): void {
  if (window !== window.top) {
    return;
  }
  const visible = (selector: string, least: number, most: number) =>
    [...document.querySelectorAll<HTMLElement | SVGElement>(selector)].filter((element) => {
      const { width, height, left, top } = element.getBoundingClientRect();
      const y = top + window.scrollY;
      const inside = left >= 0 && left + width <= document.documentElement.clientWidth && y >= 0;
      const x = left + width / 2;
      window.scrollTo({ top: y - 300, behavior: 'instant' });
      const at = element.getBoundingClientRect();
      const hit = document.elementFromPoint(x, at.top + at.height / 2);
      return (
        inside &&
        y + height < 20_000 &&
        Math.min(width, height) >= least &&
        height <= most &&
        element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        hit !== null &&
        element.contains(hit)
      );
    });
  const middle = <T>(list: T[]) => list[Math.floor(list.length / 2)];
  setTimeout(() => {
    const texts = visible('p, li, h2, h3', 12, 400).filter(
      (element) => (element.textContent ?? '').trim().length > 20,
    );
    const icons = visible('svg, img', 10, 64);
    let moved = true;
    const target = middle(kind === 'icon' ? icons : texts);
    if (target && kind !== 'none') {
      if (kind === 'pixel') {
        const dot = document.createElement('div');
        const { left, top } = target.getBoundingClientRect();
        const dark = matchMedia('(prefers-color-scheme: dark)').matches;
        dot.style.cssText = `position:absolute;width:1px;height:1px;z-index:2147483647;background:${dark ? '#777' : '#888'};left:${Math.round(left + window.scrollX) + 5}px;top:${Math.round(top + window.scrollY) + 1}px`;
        document.documentElement.append(dot);
      } else if (kind === 'colour') {
        const [red = 0, green = 0, blue = 0] = (
          getComputedStyle(target).color.match(/[\d.]+/g) ?? []
        ).map(Number);
        const step = red + green + blue > 380 ? -8 : 8;
        const colour = `rgb(${red + step}, ${green + step}, ${blue + step})`;
        for (const element of [target, ...target.querySelectorAll<HTMLElement>('*')]) {
          element.style.setProperty('color', colour, 'important');
        }
      } else if (kind === 'icon') {
        target.style.setProperty('visibility', 'hidden', 'important');
      } else if (kind === 'wrap') {
        target.append(' and then some more words that did not fit on the last line before');
      } else {
        const { height } = target.getBoundingClientRect();
        const padding = Number.parseFloat(getComputedStyle(target).paddingTop) + 1;
        target.style.setProperty('padding-top', `${padding}px`, 'important');
        moved = Math.round(target.getBoundingClientRect().height - height) === 1;
      }
    }
    if (banner > 0) {
      const room = document.createElement('div');
      room.className = 'lookdrift-banner';
      room.style.cssText = `height:${banner}px;background:#fd0`;
      document.body.prepend(room);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    Object.assign(window, { mutated: kind === 'none' || (target !== undefined && moved) });
  }, 9000);
}
