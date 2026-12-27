// Revalidates a tag and polls `/` until the entry is another one.
//   node revalidate.mjs <base url> [--read full|drop] [--entry shell|runtime] [--trials 5] [--deadline 30000] [--interval 250] [--query mode=max]
import { parseArgs } from 'node:util';

import { entries, get, sleep } from './client.mjs';
const {
  values: o,
  positionals: [base],
} = parseArgs({
  allowPositionals: true,
  options: {
    read: { type: 'string', default: 'full' },
    entry: { type: 'string', default: 'shell' },
    trials: { type: 'string', default: '5' },
    deadline: { type: 'string', default: '30000' },
    interval: { type: 'string', default: '250' },
    query: { type: 'string', default: '' },
    label: { type: 'string', default: '' },
    path: { type: 'string', default: '/' },
    api: { type: 'string', default: 'revalidate' },
  },
});
let passed = 0;
for (let trial = 1; trial <= Number(o.trials); trial += 1) {
  const before = await entries(base, o.read, o.path);
  const started = Date.now();
  const post = await get(
    `${base}/api/${o.api}?tag=bench-${o.entry}${o.query ? `&${o.query}` : ''}`,
    { method: 'POST' },
  );
  let requests = 0;
  let now;
  let changed = false;
  while (Date.now() - started < Number(o.deadline)) {
    now = await entries(base, o.read, o.path);
    requests += 1;
    if (now[o.entry]?.id && now[o.entry].id !== before[o.entry]?.id) {
      changed = true;
      break;
    }
    await sleep(Number(o.interval));
  }
  const elapsedMs = Date.now() - started;
  const after = [await entries(base, 'full', o.path), await entries(base, 'full', o.path)];
  const stays = changed && after.every((e) => e[o.entry]?.id === now[o.entry].id);
  const other = o.entry === 'shell' ? 'runtime' : 'shell';
  passed += changed ? 1 : 0;
  console.log(
    JSON.stringify({
      label: o.label,
      read: o.read,
      entry: o.entry,
      trial,
      post: post.status,
      changed,
      requests,
      elapsedMs,
      stays,
      otherKept: now?.[other]?.id === before[other]?.id,
      how: now?.how,
      cache: now?.cache,
      freshAfterRevalidation: changed ? Date.parse(now[o.entry].at) >= started - 1000 : null,
    }),
  );
}
console.log(
  JSON.stringify({
    label: o.label,
    read: o.read,
    entry: o.entry,
    summary: `${passed}/${o.trials}`,
  }),
);
