import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstFrame } from '../src/gif.ts';
import { alias, lookdrift, page, quick, site } from './site.ts';

const start = [...Buffer.from('GIF89a'), 1, 0, 1, 0, 0x80, 0, 0, 255, 0, 0, 0, 0, 255];
const loop = [0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0];
const frame = (delay: number, colour: number) => [
  ...[0x21, 0xf9, 4, 4, delay, 0, 0, 0],
  ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, colour, 1, 0],
];
const moving = Buffer.from([...start, ...loop, ...frame(3, 0x44), ...frame(7, 0x4c), 0x3b]);

test('leaves the first picture of a moving GIF', () => {
  assert.deepEqual([...firstFrame(moving)], [...start, ...frame(3, 0x44), 0x3b]);
});

test('leaves everything else as it is', () => {
  const others = [
    Buffer.from('<svg/>'),
    Buffer.from('GIF89a'),
    Buffer.from([...start, 0x3b]),
    Buffer.from([...start, 0x99, 1, 2]),
    ...Array.from({ length: 40 }, (_, at) => moving.subarray(0, at)),
  ];
  for (const other of others) {
    assert.equal(firstFrame(other), other);
  }
});

test('finds no difference in a page with a moving GIF, in every browser', async (t) => {
  const address = await site(t, ({ url }, response) => {
    if (url === '/a.gif') {
      response.setHeader('content-type', 'image/gif');
      response.end(moving);
      return;
    }
    response.setHeader('content-type', 'text/html');
    response.end(page('<img src="/a.gif" width="80" height="80" alt="">'));
  });
  const { status, err } = await lookdrift([
    ...['compare', ...quick.slice(2), '--max-pages', '1', address, alias(address)],
  ]);
  assert.deepEqual([status, err], [0, '']);
});
