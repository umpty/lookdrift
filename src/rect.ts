export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function area(rect: Rect): number {
  return rect.width * rect.height;
}

/** The smallest rectangle around both. An empty one counts as a point. */
export function around(one: Rect, other: Rect): Rect {
  const x = Math.min(one.x, other.x);
  const y = Math.min(one.y, other.y);
  return {
    x,
    y,
    width: Math.max(one.x + one.width, other.x + other.width) - x,
    height: Math.max(one.y + one.height, other.y + other.height) - y,
  };
}

/** Whether two rectangles are at most `gap` pixels apart. */
export function near(one: Rect, other: Rect, gap: number): boolean {
  return (
    one.x <= other.x + other.width + gap &&
    other.x <= one.x + one.width + gap &&
    one.y <= other.y + other.height + gap &&
    other.y <= one.y + one.height + gap
  );
}

/** Grows a rectangle on every side and keeps it inside a picture. */
export function grow(rect: Rect, by: number, width: number, height: number): Rect {
  const x = Math.max(0, rect.x - by);
  const y = Math.max(0, rect.y - by);
  return {
    x,
    y,
    width: Math.min(width, rect.x + rect.width + by) - x,
    height: Math.min(height, rect.y + rect.height + by) - y,
  };
}
