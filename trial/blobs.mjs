// blobs.mjs <a> <b>: the blobs that only one of two builds has, paired by where bundle.json names them, and where they first differ once keys are out
import { readFileSync } from 'node:fs';
import path from 'node:path';
const [a, b] = process.argv.slice(2);
const where = (root) => { const out = new Map(); const walk = (v, p) => { if (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)) out.set(p, v); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${p}/${k}`); }; walk(JSON.parse(readFileSync(path.join(root, 'bundle.json'), 'utf8')), ''); return out; };
const wa = where(a), wb = where(b); const seen = new Set(); let same = 0;
for (const [p, x] of wa) { const y = wb.get(p); if (x === y) { same += 1; continue; } if (seen.has(x + y)) continue; seen.add(x + y);
  const t = (r, h) => { try { return readFileSync(path.join(r, 'blobs', h)).toString('latin1'); } catch { return `not a blob ${h}`; } };
  const n = (s) => s.replace(/(trial\d*)[\\/]+(?:app|same)(?=[\\/"])/g, '$1/<checkout>').replace(/[0-9a-f]{64}|[0-9a-f]{32}/g, '#').replace(/[A-Za-z0-9+/]{43}=/g, '%');
  const s = t(a, x), u = t(b, y ?? ''); const ns = n(s), nu = n(u); let i = 0; while (i < ns.length && ns[i] === nu[i]) i += 1;
  console.log(p, s.length, u.length, ns === nu ? 'the same but for keys' : `differs at ${i}: ${JSON.stringify(ns.slice(Math.max(0, i - 60), i + 80))} | ${JSON.stringify(nu.slice(Math.max(0, i - 60), i + 80))}`); }
console.log('same', same);
