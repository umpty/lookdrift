import type { Frame, JSHandle, Page } from 'playwright-core';
import * as inpage from './inpage.ts';
import { decodePng, type Picture } from './png.ts';

/** What was hidden in the parts of a page that scroll, drawn below each other. */
export interface Opened {
  readonly pictures: readonly Picture[];
  readonly boxes: readonly inpage.Box[];
  readonly notes: readonly string[];
  readonly areas: JSHandle<Element[]>;
  readonly strips: readonly inpage.Strip[];
}

const mostSteps = 60;
const mostStepsEach = 24;

interface Place {
  readonly frame: Frame;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

/** Where a frame is in its page. Undefined when it cannot be seen. */
async function placeOf(frame: Frame, page: Page): Promise<Place | undefined> {
  if (frame === page.mainFrame()) {
    return { frame, name: '', x: 0, y: 0 };
  }
  const element = await frame.frameElement();
  const box = (await element.isVisible()) ? await element.boundingBox() : null;
  if (!box) {
    return undefined;
  }
  const inner = await element.evaluate(inpage.innerPlace);
  return { frame, name: inner.name, x: box.x + inner.x, y: box.y + inner.y };
}

/**
 * Scrolls through every part of a page that scrolls on its own, and takes pictures of what was
 * hidden. `room` is how many rows fit below the page. What is not looked at is named.
 */
export async function openAreas(
  page: Page,
  size: { readonly width: number; readonly height: number },
  room: number,
  settle: () => Promise<void>,
): Promise<Opened> {
  const pictures: Picture[] = [];
  const boxes: inpage.Box[] = [];
  const notes: string[] = [];
  const strips: inpage.Strip[] = [];
  let end = size.height;
  const shoot = async (area: inpage.Area, row: number, rows: number) => {
    const x = Math.max(0, Math.round(area.x));
    const width = Math.min(size.width, Math.round(area.x) + area.width) - x;
    const file = await page.screenshot({
      fullPage: true,
      clip: { x, y: Math.round(area.y) + row, width, height: rows },
      animations: 'disabled',
      caret: 'hide',
    });
    pictures.push(decodePng(file));
    end += rows;
  };
  /** Draws what is above and what is below the part that can be seen. False when it could not draw all. */
  const open = async (
    { frame }: Place,
    areas: JSHandle<Element[]>,
    at: number,
    area: inpage.Area,
  ): Promise<boolean> => {
    const { height, whole } = area;
    const until = pictures.length + mostStepsEach;
    for (const [from, to] of [
      [0, area.top],
      [area.top + height, whole],
    ] as const) {
      for (let row = from; row < to; ) {
        const steps = pictures.length;
        if (steps >= mostSteps || steps >= until || end - size.height + height > room) {
          return false;
        }
        const top = Math.min(row, whole - height);
        const now = await frame.evaluate(inpage.area, { areas, at, top });
        await settle();
        const offset = row - (now?.top ?? Number.POSITIVE_INFINITY);
        if (offset < 0 || offset >= height) {
          return false;
        }
        const rows = Math.min(height - offset, to - row);
        await shoot(area, offset, rows);
        row += rows;
      }
    }
    return true;
  };
  let main: JSHandle<Element[]> | undefined;
  for (const frame of page.frames()) {
    const isMain = frame === page.mainFrame();
    const areas = await frame.evaluateHandle(inpage.scrollers).catch((error: unknown) => {
      if (isMain) {
        throw error;
      }
      return undefined;
    });
    main ??= areas;
    const place = areas && (await placeOf(frame, page).catch(() => undefined));
    const count = place ? await areas.evaluate((all) => all.length) : 0;
    for (let at = 0; place && at < count; at++) {
      const found = await frame.evaluate(inpage.area, { areas, at });
      if (!found) {
        continue;
      }
      const [x, y] = [place.x + found.x, place.y + found.y];
      const { width, height, top, whole, isWider } = found;
      if (x >= size.width || y >= size.height || x + width <= 0 || y + height <= 0) {
        continue;
      }
      const inner = found.name === 'html' ? '' : found.name;
      const name = [place.name, inner].filter((part) => part !== '').join(' ');
      if (isWider) {
        notes.push(`${name} reaches further to the side than was looked at`);
      }
      if (whole <= height + 1) {
        continue;
      }
      const start = end;
      const isShown = found.open && y >= 0 && y + height <= size.height + 1;
      const isWhole = isShown && (await open(place, areas, at, { ...found, name, x, y }));
      await frame.evaluate(inpage.area, { areas, at, top });
      if (end > start) {
        boxes.push([0, start, width, end - start, name, 0]);
      }
      if (isMain && end > start) {
        strips.push({ at, top: start, height: end - start });
      }
      if (!isWhole) {
        notes.push(`${name} scrolls, and what is hidden in it was not all looked at`);
      }
    }
  }
  if (!main) {
    throw new Error('the page has no main frame');
  }
  return { pictures, boxes, notes: [...new Set(notes)], areas: main, strips };
}

/** Puts pictures below each other. The width is that of the first. */
export function stack(first: Picture, others: readonly Picture[]): Picture {
  const { width } = first;
  const height = others.reduce((sum, one) => sum + one.height, first.height);
  const pixels = new Uint32Array(width * height).fill(0xffffffff);
  let top = 0;
  for (const one of [first, ...others]) {
    for (let y = 0; y < one.height; y++) {
      const row = one.pixels.subarray(y * one.width, y * one.width + Math.min(width, one.width));
      pixels.set(row, (top + y) * width);
    }
    top += one.height;
  }
  return { width, height, pixels };
}
