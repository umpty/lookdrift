import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { decodePng, encodePng, PngError } from '../src/png.ts';
import { Canvas } from './drawing.ts';

function chunk(kind: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
  const whole = Buffer.alloc(body.length + 8);
  whole.writeUInt32BE(data.length, 0);
  body.copy(whole, 4);
  whole.writeUInt32BE(crc32(body), body.length + 4);
  return whole;
}

function png(width: number, height: number, type: number, raw: number[], depth = 8): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, type, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('tEXt', Buffer.from('a comment')),
    chunk('IDAT', deflateSync(Buffer.from(raw))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('gives back the picture that was written', () => {
  const picture = new Canvas(61, 47, 0xff30a0f0).text(3, 5, 40, 7, 0xff123456);
  const read = decodePng(encodePng(picture));
  assert.deepEqual([read.width, read.height], [61, 47]);
  assert.deepEqual(read.pixels, picture.pixels);
});

test('undoes every filter', () => {
  const first = [0, 10, 20, 30, 40, 50, 60];
  const rows = [
    [1, 1, 2, 3, 4, 5, 6],
    [2, 1, 2, 3, 4, 5, 6],
    [3, 1, 2, 3, 4, 5, 6],
    [4, 1, 2, 3, 4, 5, 6],
  ];
  const { pixels } = decodePng(png(2, 5, 2, [...first, ...rows.flat()]));
  const colours = [...pixels].map((value) => [
    value & 255,
    (value >> 8) & 255,
    (value >> 16) & 255,
  ]);
  assert.deepEqual(colours.slice(0, 6), [
    [10, 20, 30],
    [40, 50, 60],
    [1, 2, 3],
    [5, 7, 9],
    [2, 4, 6],
    [9, 12, 15],
  ]);
  assert.deepEqual(colours.slice(6), [
    [2, 4, 6],
    [9, 13, 16],
    [3, 6, 9],
    [13, 18, 22],
  ]);
});

test('lays transparent pixels on white', () => {
  const { pixels } = decodePng(png(2, 1, 6, [0, 0, 0, 0, 128, 0, 0, 0, 0]));
  assert.deepEqual([...pixels], [0xff7f7f7f, 0xffffffff]);
});

const whole = png(2, 1, 2, [0, 1, 2, 3, 4, 5, 6]);
const flipped = Buffer.from(whole);
flipped[whole.length - 20] = (flipped[whole.length - 20] ?? 0) ^ 1;
const broken: Record<string, Buffer> = {
  'text instead of a picture': Buffer.from('<html>'),
  'a file that is cut off': whole.subarray(0, -16),
  'a file without an end': whole.subarray(0, 40),
  'a flipped bit': flipped,
  'less data than the size says': png(2, 2, 2, [0, 1, 2, 3, 4, 5, 6]),
  'more data than the size says': png(1, 1, 2, [0, 1, 2, 3, 4, 5, 6]),
  'a filter that does not exist': png(2, 1, 2, [9, 1, 2, 3, 4, 5, 6]),
  'a palette': png(2, 1, 3, [0, 1, 2]),
  '16 bits': png(1, 1, 2, [0, 1, 2, 3, 4, 5, 6], 16),
  'no size': png(0, 1, 2, [0]),
  'a size that fits no memory': png(4_000_000_000, 4_000_000_000, 2, [0]),
};

for (const [name, file] of Object.entries(broken)) {
  test(`refuses ${name}`, () => {
    assert.throws(() => decodePng(file), PngError);
  });
}
