import type { Change } from './compare.ts';
import type { Box } from './inpage.ts';
import type { Rect } from './rect.ts';

/** An area with the name of the element it is in. */
export interface Named extends Rect {
  readonly element: string;
}

const landmarks = /^(header|nav|main|footer|aside|dialog|form)\b/;
const nobody = 'page';

const rectOf = ([x, y, width, height]: Box): Rect => ({ x, y, width, height });

/** What is drawn of an element can reach a bit over its edges. */
const over = 2;

function holds([x, y, width, height]: Box, rect: Rect): boolean {
  return (
    x < rect.x + over &&
    y < rect.y + over &&
    x + width > rect.x + rect.width - over &&
    y + height > rect.y + rect.height - over
  );
}

/** The smallest element around an area, and its name after the part of the page it is in. */
export function findElement(
  elements: readonly Box[],
  rect: Rect,
): { readonly name: string; readonly box?: Box } {
  const around = elements.filter((box) => holds(box, rect));
  const box = around.reduce<Box | undefined>(
    (best, one) => (best && best[2] * best[3] < one[2] * one[3] ? best : one),
    undefined,
  );
  if (!box) {
    return { name: nobody };
  }
  const landmark = around.find((one) => landmarks.test(one[4]) && one !== box);
  return { name: landmark ? `${landmark[4]} ${box[4]}` : box[4], box };
}

export function nameAreas(elements: readonly Box[], rects: readonly Rect[]): Named[] {
  return rects.map((rect) => ({ ...rect, element: findElement(elements, rect).name }));
}

/** The outermost elements inside an area that are not on the other side. */
function alone(
  boxes: readonly Box[],
  rect: Rect,
  isPaired: (box: Box) => boolean,
): { readonly all: number; readonly own: Box[] } {
  const whole: Box = [rect.x, rect.y, rect.width, rect.height, '', 0];
  const inside = boxes.filter((box) => holds(whole, rectOf(box)));
  const own = inside.filter((box) => !isPaired(box));
  const isInner = (box: Box) =>
    own.some((one) => one !== box && one[4] !== box[4] && holds(one, rectOf(box)));
  return { all: inside.length, own: own.filter((box) => !isInner(box)) };
}

/**
 * The element that a change is about. What came or went is named itself, also when a page filled the
 * place with nothing, which `blank` tells for both sides.
 */
export function nameChange(
  { kind, before, after }: Change,
  boxesBefore: readonly Box[],
  boxesAfter: readonly Box[],
  isPaired: (box: Box) => boolean,
  blank: { readonly before: boolean; readonly after: boolean },
): { readonly kind: Change['kind']; readonly name: string; readonly box?: Box } {
  const old = alone(boxesBefore, before, isPaired);
  const now = alone(boxesAfter, after, isPaired);
  let told = kind;
  if (kind === 'changed' && blank.before && old.all === 0 && now.own.length > 0) {
    told = 'added';
  } else if (kind === 'changed' && blank.after && now.all === 0 && old.own.length > 0) {
    told = 'removed';
  }
  const isGone = told === 'removed';
  const boxes = isGone ? boxesBefore : boxesAfter;
  const around = findElement(boxes, isGone ? before : after);
  const [first, ...others] = isGone ? old.own : now.own;
  const isAlone = first && (others.length === 0 || around.name === nobody);
  const isNamed = isAlone && (told === 'added' || told === 'removed');
  return { kind: told, ...(isNamed ? findElement(boxes, rectOf(first)) : around) };
}
