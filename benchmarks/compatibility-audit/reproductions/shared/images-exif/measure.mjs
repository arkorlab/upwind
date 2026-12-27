import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { sanitizeExif } from '../../../../../packages/runtime/src/native/image-exif.ts';

/**
 * Gives Next.js's EXIF fixtures to Miniflare's stand-in for Cloudflare Images, as they are and with
 * their EXIF cleaned the way Next.js's own server cleans it before it decodes a picture.
 *
 *   node measure.mjs <next.js>/test/e2e/app-dir/image-optimizer-sanitize-exif/public
 */
const [fixtures] = process.argv.slice(2);
if (fixtures === undefined) {
  throw new Error('measure.mjs takes the directory of the fixtures');
}
const require = createRequire(
  new URL('../../../../../packages/local/package.json', import.meta.url),
);
const { convertV4MiniflareOptions, Miniflare } = require('miniflare');

const WAIT_MS = 10_000;
const SCRIPT = `export default {
  async fetch(request, env) {
    const image = await env.IMAGES.input(request.body)
      .transform({ width: 64 })
      .output({ format: 'image/webp' });
    return image.response();
  },
};`;

const read = (file) => Buffer.from(readFileSync(path.join(fixtures, file)));
const start = () =>
  new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'images',
          modules: true,
          compatibilityDate: '2026-09-15',
          images: { binding: 'IMAGES' },
          script: SCRIPT,
        },
      ],
    }),
  );
const wait = (ms, value) => new Promise((resolve) => setTimeout(resolve, ms, value));

async function ask(stack, body) {
  const at = Date.now();
  const answer = await Promise.race([
    stack.dispatchFetch('http://images/', { method: 'POST', body }).then(
      async (response) => {
        await response.arrayBuffer();
        return `${response.status} ${response.headers.get('content-type')}`;
      },
      (error) => `error: ${error.message}`,
    ),
    wait(WAIT_MS, 'no answer'),
  ]);
  return `${answer} after ${((Date.now() - at) / 1000).toFixed(1)} s`;
}

const CYCLIC = [
  'exif-cycle-jpeg.jpg',
  'exif-cycle-jpeg-big-endian.jpg',
  'exif-cycle-png.png',
  'exif-cycle-webp.webp',
  'exif-cycle-avif-mini.avif',
];
const ORDINARY = 'exif-orientation-long-big-endian.jpg';

console.log('One file, a service of its own:');
for (const file of [...CYCLIC, ORDINARY]) {
  const cleaned = read(file);
  await sanitizeExif(cleaned).catch(() => undefined);
  for (const [name, bytes] of [
    ['as it is', read(file)],
    ['cleaned ', cleaned],
  ]) {
    const stack = start();
    console.log(`  ${file}, ${name}: ${await ask(stack, bytes)}`);
    await Promise.race([stack.dispose(), wait(3000)]);
  }
}

console.log(`${ORDINARY}, from a service that was given cyclic files before it:`);
for (const before of [0, 1, 2, 3, 4]) {
  const stack = start();
  for (const file of CYCLIC.slice(0, before)) {
    void stack
      .dispatchFetch('http://images/', { method: 'POST', body: read(file) })
      .catch(() => undefined);
  }
  await wait(1000);
  console.log(`  after ${before}: ${await ask(stack, read(ORDINARY))}`);
  await Promise.race([stack.dispose(), wait(3000)]);
}
process.exit(0);
