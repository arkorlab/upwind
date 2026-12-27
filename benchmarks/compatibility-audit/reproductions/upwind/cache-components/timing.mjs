// When each part of a page is on the wire, for the first request after a start and for later ones, and who made the shell.
//   node timing.mjs <base url> <server started ms> [--path /] [--warm 10] [--label x]
import { parseArgs } from 'node:util';

import { get } from './client.mjs';
const {
  values: o,
  positionals: [base, startedMs],
} = parseArgs({
  allowPositionals: true,
  options: {
    path: { type: 'string', default: '/' },
    warm: { type: 'string', default: '10' },
    label: { type: 'string', default: '' },
  },
});
const MARKS = [
  'shell-title',
  'cached-shell',
  'fallback-fast',
  'fallback-slow',
  'shell-end',
  'cached-runtime',
  'dynamic-fast',
  'dynamic-slow',
];
const rows = [];
for (let i = 0; i <= Number(o.warm); i += 1) {
  const r = await get(`${base}${o.path}`, { marks: MARKS });
  const m = /data-bench="cached-shell" data-id="([^"]*)"[^>]*>([^<]*)</.exec(r.text);
  const shell = Math.max(
    ...['shell-title', 'cached-shell', 'fallback-fast', 'fallback-slow', 'shell-end']
      .map((k) => r.at[k])
      .filter((v) => v !== undefined),
  );
  rows.push({
    n: i,
    status: r.status,
    how: r.how,
    headers: r.at.headers,
    firstByte: r.firstByteAt,
    shell,
    fast: r.at['dynamic-fast'],
    slow: r.at['dynamic-slow'],
    end: r.endAt,
    chunks: r.chunks,
    shellId: m?.[1]?.slice(0, 8),
    madeByBuild: m ? Date.parse(m[2]) < Number(startedMs) : null,
  });
  if (i === 0)
    console.error(
      o.label,
      Object.fromEntries(
        Object.entries(r.headers).filter(([k]) =>
          /cache|postponed|vinext|opennext|nextjs/i.test(k),
        ),
      ),
    );
}
const f = (v) => (v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const med = (key) => {
  const l = rows
    .slice(1)
    .map((r) => r[key])
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  return l.length
    ? { median: f(l[Math.floor(l.length / 2)]), min: f(l[0]), max: f(l.at(-1)) }
    : null;
};
const [cold] = rows;
console.log(
  JSON.stringify({
    label: o.label,
    path: o.path,
    cold: {
      firstByte: f(cold.firstByte),
      shell: f(cold.shell),
      fast: f(cold.fast),
      slow: f(cold.slow),
      end: f(cold.end),
      madeByBuild: cold.madeByBuild,
      status: cold.status,
    },
    warm: {
      firstByte: med('firstByte'),
      shell: med('shell'),
      fast: med('fast'),
      slow: med('slow'),
      madeByBuild: rows.at(-1).madeByBuild,
    },
    oneShellForAll: new Set(rows.map((r) => r.shellId)).size === 1,
    chunks: rows.map((r) => r.chunks),
  }),
);
