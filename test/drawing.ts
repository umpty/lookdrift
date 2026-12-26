import type { Picture } from '../src/png.ts';
import type { Rect } from '../src/rect.ts';

const white = 0xffffffff;
export const black = 0xff000000;

/** A picture to draw rectangles and lines of made up text on. */
export class Canvas implements Picture {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint32Array;

  constructor(width: number, height: number, background = white) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint32Array(width * height).fill(background);
  }

  fill({ x, y, width, height }: Rect, colour: number): this {
    for (let row = y; row < Math.min(this.height, y + height); row++) {
      this.pixels.fill(
        colour,
        row * this.width + x,
        row * this.width + Math.min(this.width, x + width),
      );
    }
    return this;
  }

  /** Draws a line of 12 pixels high that looks like no line with another seed. */
  text(x: number, y: number, width: number, seed: number, colour = black): this {
    let state = seed * 7919 + 1;
    for (let row = y; row < y + 12; row++) {
      for (let column = x; column < x + width; column++) {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        if ((state >>> 16) % 3 === 0 && row < this.height && column < this.width) {
          this.pixels[row * this.width + column] = colour;
        }
      }
    }
    return this;
  }
}
