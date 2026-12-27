import { crc32, deflateSync, inflateSync } from 'node:zlib';

/** A picture with one value per pixel. The value 0 stands for a pixel that is not compared. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint32Array;
}

export class PngError extends Error {}

const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** More would not fit in memory a few times. */
export const mostPixels = 45_000_000;
const opaque = 0xff000000;

interface Header {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
}

function readHeader(data: Buffer): Header {
  if (data.length !== 13) {
    throw new PngError('damaged header');
  }
  const width = data.readUInt32BE(0);
  const height = data.readUInt32BE(4);
  const channels = { 2: 3, 6: 4 }[data.readUInt8(9)];
  if (data.readUInt8(8) !== 8 || channels === undefined || data.readUInt8(12) !== 0) {
    throw new PngError('only plain RGB and RGBA pictures are supported');
  }
  if (width === 0 || height === 0 || width * height > mostPixels) {
    throw new PngError(`cannot hold a picture of ${width} by ${height}`);
  }
  return { width, height, channels };
}

function readChunks(file: Buffer): { header: Header; data: Buffer } {
  if (!file.subarray(0, 8).equals(signature)) {
    throw new PngError('not a PNG file');
  }
  const parts: Buffer[] = [];
  let header: Header | undefined;
  let at = 8;
  while (at + 12 <= file.length) {
    const length = file.readUInt32BE(at);
    const end = at + 8 + length;
    if (end + 4 > file.length) {
      throw new PngError('the file ends too early');
    }
    if (crc32(file.subarray(at + 4, end)) !== file.readUInt32BE(end)) {
      throw new PngError('the file is damaged');
    }
    const kind = file.toString('latin1', at + 4, at + 8);
    if (kind === 'IHDR') {
      header = readHeader(file.subarray(at + 8, end));
    } else if (kind === 'IDAT') {
      parts.push(file.subarray(at + 8, end));
    } else if (kind === 'IEND') {
      if (header) {
        return { header, data: Buffer.concat(parts) };
      }
      break;
    }
    at = end + 4;
  }
  throw new PngError('the file ends too early');
}

function unfilter(raw: Uint8Array, { width, height, channels }: Header): void {
  const stride = width * channels;
  for (let row = 0; row < height; row++) {
    const start = row * (stride + 1) + 1;
    const filter = raw[start - 1];
    const above = row === 0 ? -1 : start - stride - 1;
    for (let i = 0; i < stride; i++) {
      const left = i < channels ? 0 : (raw[start + i - channels] ?? 0);
      const up = above < 0 ? 0 : (raw[above + i] ?? 0);
      let guess = 0;
      if (filter === 1) {
        guess = left;
      } else if (filter === 2) {
        guess = up;
      } else if (filter === 3) {
        guess = (left + up) >> 1;
      } else if (filter === 4) {
        const corner = above < 0 || i < channels ? 0 : (raw[above + i - channels] ?? 0);
        const toLeft = Math.abs(up - corner);
        const toUp = Math.abs(left - corner);
        const toCorner = Math.abs(left + up - 2 * corner);
        guess = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      } else {
        if (filter !== 0) {
          throw new PngError('the file is damaged');
        }
        break;
      }
      raw[start + i] = (raw[start + i] ?? 0) + guess;
    }
  }
}

function onWhite(value: number, alpha: number): number {
  return alpha === 255 ? value : Math.round((value * alpha + 255 * (255 - alpha)) / 255);
}

/** Reads a PNG file. Transparent pixels are laid on white. Throws a PngError when the file cannot be read. */
export function decodePng(file: Buffer): Picture {
  const { header, data } = readChunks(file);
  const { width, height, channels } = header;
  const size = (width * channels + 1) * height;
  let raw: Buffer;
  try {
    raw = inflateSync(data, { maxOutputLength: size });
  } catch (error) {
    throw new PngError('the file is damaged', { cause: error });
  }
  if (raw.length !== size) {
    throw new PngError('the file is damaged');
  }
  unfilter(raw, header);
  const pixels = new Uint32Array(width * height);
  let from = 0;
  for (let row = 0, to = 0; row < height; row++) {
    from++;
    for (let column = 0; column < width; column++, to++, from += channels) {
      const alpha = channels === 4 ? (raw[from + 3] ?? 0) : 255;
      const red = onWhite(raw[from] ?? 0, alpha);
      const green = onWhite(raw[from + 1] ?? 0, alpha);
      const blue = onWhite(raw[from + 2] ?? 0, alpha);
      pixels[to] = (opaque | (blue << 16) | (green << 8) | red) >>> 0;
    }
  }
  return { width, height, pixels };
}

function chunk(kind: string, data: Buffer): Buffer {
  const whole = Buffer.alloc(data.length + 12);
  whole.writeUInt32BE(data.length, 0);
  whole.write(kind, 4, 'latin1');
  data.copy(whole, 8);
  whole.writeUInt32BE(crc32(whole.subarray(4, data.length + 8)), data.length + 8);
  return whole;
}

/** Whether a file shows a single colour. A file that is large for its picture is not read for that. */
export function isEmpty(file: Buffer): boolean {
  const pixels = file.length < 24 ? 0 : file.readUInt32BE(16) * file.readUInt32BE(20);
  if (pixels === 0 || file.length > 5000 + pixels / 100) {
    return false;
  }
  const { pixels: values } = decodePng(file);
  return values.every((value) => value === values[0]);
}

/** Writes a picture as an RGB PNG file. */
export function encodePng({ width, height, pixels }: Picture, level = 9): Buffer {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row++) {
    const start = row * stride;
    raw[start] = row === 0 ? 0 : 2;
    for (let column = 0; column < width; column++) {
      const value = pixels[row * width + column] ?? 0;
      const above = row === 0 ? 0 : (pixels[(row - 1) * width + column] ?? 0);
      const to = start + 1 + column * 3;
      raw[to] = (value & 255) - (above & 255);
      raw[to + 1] = ((value >>> 8) & 255) - ((above >>> 8) & 255);
      raw[to + 2] = ((value >>> 16) & 255) - ((above >>> 16) & 255);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
