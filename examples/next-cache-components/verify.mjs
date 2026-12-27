/**
 * Asks a running copy of this app whether its cache works, by the ids on the page rather than by
 * status codes: `node verify.mjs [origin]`, http://localhost:3000 by default. Exits 1 on a failure.
 */
const origin = process.argv[2] ?? 'http://localhost:3000';
const POLL_MS = 250;
const DEADLINE_MS = 30_000;
/** For one request and its whole body: a stream that never ends must fail the check, not hang it. */
const REQUEST_MS = 15_000;

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** One full page load. A stream that breaks off, or a missing id, is a failure. */
async function load() {
  const response = await fetch(origin, { signal: AbortSignal.timeout(REQUEST_MS) });
  const html = await response.text();
  const read = (id) => new RegExp(`<code id="${id}">([0-9a-f-]{36})</code>`, 'u').exec(html)?.[1];
  const page = { product: read('product'), stock: read('stock'), request: read('request') };
  if (
    response.status !== 200 ||
    !html.includes('</html>') ||
    Object.values(page).includes(undefined)
  ) {
    throw new Error(`GET / answered ${response.status} without a complete page`);
  }
  return page;
}

async function revalidate(tag) {
  const response = await fetch(`${origin}/revalidate?tag=${tag}`, {
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_MS),
  });
  if (response.status !== 200) {
    throw new Error(`POST /revalidate?tag=${tag} answered ${response.status}`);
  }
}

function check(name, passed) {
  console.log(`${passed ? 'pass' : 'FAIL'}  ${name}`);
  if (!passed) {
    process.exitCode = 1;
  }
}

const first = await load();
const second = await load();
check('the id in the static shell is the same on two page loads', first.product === second.product);
check('the id cached at request time is the same on both', first.stock === second.stock);
check('the uncached id is new on each', first.request !== second.request);

await revalidate('unrelated');
await sleep(5000);
await load();
const kept = await load();
check(
  'revalidating another tag keeps both cached ids',
  kept.product === first.product && kept.stock === first.stock,
);

await revalidate('product');
const since = performance.now();
let loads = 0;
let page = first;
const replaced = () => page.product !== first.product && page.stock !== first.stock;
while (!replaced() && performance.now() - since < DEADLINE_MS) {
  await sleep(POLL_MS);
  page = await load();
  loads += 1;
}
const seconds = ((performance.now() - since) / 1000).toFixed(1);
check(
  `revalidating their tag replaces both cached ids (page load ${loads}, after ${seconds} s)`,
  replaced(),
);
const last = await load();
check(
  'the new ids are then kept',
  replaced() && last.product === page.product && last.stock === page.stock,
);
