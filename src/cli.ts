#!/usr/bin/env node
import { run } from './run.ts';
import type { World } from './work.ts';

const cleanup: World['cleanup'] = new Set();
const signals = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };
const patience = 5000;

for (const [signal, number] of Object.entries(signals)) {
  process.once(signal, () => {
    const stop = () => process.exit(128 + number);
    setTimeout(stop, patience).unref();
    Promise.allSettled([...cleanup].map((clean) => clean())).then(stop, stop);
  });
}

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE' && error.code !== 'EOF') {
    process.stderr.write(`lookdrift: ${error.message}\n`);
    process.exitCode = 3;
  }
});

const status = await run(process.argv.slice(2), {
  out: process.stdout,
  err: process.stderr,
  environment: process.env,
  cleanup,
});
process.exitCode ||= status;
// A browser that hangs would keep the program alive after all is said.
setTimeout(() => process.exit(), 30_000).unref();
