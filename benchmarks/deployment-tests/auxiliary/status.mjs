// status.mjs <origin>: the status of every page of `prerendered-http-status-codes` made from two errors,
// or from one, against what `next start` answers: the first access error, unless a redirect is there.
const [origin] = process.argv.slice(2);
const STATUS = {
  'not-found': 404,
  unauthorized: 401,
  forbidden: 403,
  redirect: 307,
  'permanent-redirect': 308,
};
const redirects = new Set(['redirect', 'permanent-redirect']);
const names = Object.keys(STATUS);

const pages = names.flatMap((name) =>
  ['with-suspense', 'without-suspense'].map((kind) => [`/${kind}/${name}`, STATUS[name]]),
);
for (const boundary of ['suspense', 'root']) {
  for (const first of names) {
    for (const second of names.filter((name) => name !== first)) {
      const decides = !redirects.has(first) && redirects.has(second) ? second : first;
      pages.push([`/precedence/${first}/${second}/${boundary}`, STATUS[decides]]);
    }
  }
}
const other = [];
for (const [page, expected] of pages) {
  const response = await fetch(origin + page, { redirect: 'manual' });
  await response.text();
  if (response.status !== expected) other.push(`${page}: ${response.status}, and not ${expected}`);
}
console.log(
  `${pages.length - other.length} of ${pages.length} pages answer with the status Next.js gives them`,
);
console.log(other.slice(0, 4).join('\n'));
