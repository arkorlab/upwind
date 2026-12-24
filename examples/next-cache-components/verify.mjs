/**
 * Asks a running copy of this app whether its cache works, by the ids on the page rather than by
 * status codes: `node verify.mjs [origin]`, http://localhost:3000 by default. Exits 1 on a failure.
 */
const origin = process.argv[2] ?? 'http://localhost:3000';
const POLL_MS = 250;
const DEADLINE_MS = 30_000;

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** One full page load. A stream that breaks off, or a missing id, is a failure. */
async function load() {
  const response = await fetch(origin);
  const html = await response.text();
  const read = (id) => new RegExp(`<code id="${id}">([0-9a-f-]{36})</code>`, 'u').exec(html)?.[1];
  const page = { cached: read('cached'), request: read('request') };
  if (response.status !== 200 || !html.includes('</html>') || !page.cached || !page.request) {
    throw new Error(`GET / answered ${response.status} without a complete page`);
  }
  return page;
}

async function revalidate(tag) {
  const response = await fetch(`${origin}/revalidate?tag=${tag}`, { method: 'POST' });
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
check('the cached id is the same on two page loads', first.cached === second.cached);
check('the request-time id is new on each page load', first.request !== second.request);

await revalidate('unrelated');
await sleep(5000);
await load();
check('revalidating another tag keeps the cached id', (await load()).cached === first.cached);

await revalidate('product');
const since = performance.now();
let loads = 0;
let page = first;
while (page.cached === first.cached && performance.now() - since < DEADLINE_MS) {
  await sleep(POLL_MS);
  page = await load();
  loads += 1;
}
const seconds = ((performance.now() - since) / 1000).toFixed(1);
const replaced = page.cached !== first.cached;
check(
  `revalidating its tag replaces the cached id (page load ${loads}, after ${seconds} s)`,
  replaced,
);
check('the new id is then kept', replaced && (await load()).cached === page.cached);
