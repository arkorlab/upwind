// Temporary, for the review of pull request 785. Stands in front of the built adapter: records the
// output names Next.js handed over with a `\` in them, optionally rewrites them with `/`, calls the
// real adapter, and then reads what the adapter wrote, so a Windows build can be followed past the
// first name it refuses and a build that succeeds can be read for the names it kept.
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

import real from './index.real.js';

export * from './index.real.js';

const LOG = process.env.PROBE_LOG;
const NORMALIZE = process.env.PROBE_NORMALIZE === '1';
const KEYS = ['id', 'pathname', 'parentOutputId'];
const SHOWN = 6;

function note(line) {
  if (LOG !== undefined) appendFileSync(LOG, `${line}\n`);
}

/** The name as a POSIX build would have had it. */
function slashed(key, name) {
  const withSlashes = name.replaceAll('\\', '/');
  return key === 'pathname' ? withSlashes.replaceAll(/\/{2,}/g, '/') : withSlashes;
}

function summarize(label, names) {
  note(`    ${label}: ${String(names.length)}`);
  for (const name of names.slice(0, SHOWN)) note(`        ${name}`);
}

function readBundle(projectDir) {
  try {
    const bundle = JSON.parse(readFileSync(path.join(projectDir, '.arkor', 'bundle.json'), 'utf8'));
    const files = (bundle.staticFiles ?? []).map((file) => file.pathname);
    const prerenders = (bundle.prerenders ?? []).map((one) => one.pathname);
    note(`    bundle.json: ${String(files.length)} static files, ${String(prerenders.length)} prerenders`);
    summarize('static file pathnames with a backslash', files.filter((name) => name.includes('\\')));
    summarize('static file pathnames under /_next/static/ without one', files.filter((name) => name.startsWith('/_next/static/') && !name.includes('\\')));
    summarize('prerender pathnames with a backslash', prerenders.filter((name) => name.includes('\\')));
    const immutable = (bundle.staticFiles ?? []).filter((file) => file.immutable === true).length;
    note(`    static files marked immutable: ${String(immutable)}`);
  } catch (error) {
    note(`    bundle.json: not read (${String(error)})`);
  }
}

export default {
  ...real,
  async onBuildComplete(ctx) {
    const seen = { prerenders: [], staticFiles: [], other: [] };
    let withoutHash = 0;
    for (const [kind, value] of Object.entries(ctx.outputs ?? {})) {
      const list = Array.isArray(value) ? value : value ? [value] : [];
      for (const output of list) {
        if (kind === 'staticFiles' && output?.immutableHash === undefined) withoutHash += 1;
        for (const key of KEYS) {
          const name = output?.[key];
          if (typeof name !== 'string' || !name.includes('\\')) continue;
          (seen[kind] ?? seen.other).push(`${kind}.${key} = ${name}`);
          if (NORMALIZE) {
            try {
              output[key] = slashed(key, name);
            } catch (error) {
              note(`    could not rewrite ${kind}.${key}: ${String(error)}`);
            }
          }
        }
      }
    }
    note(`== ${path.basename(ctx.projectDir)} (names ${NORMALIZE ? 'rewritten with /' : 'as Next.js handed them'})`);
    summarize('prerender ids and pathnames with a backslash', seen.prerenders);
    summarize('static file ids and pathnames with a backslash', seen.staticFiles);
    summarize('other output names with a backslash', seen.other);
    note(`    static files handed over: ${String(ctx.outputs?.staticFiles?.length ?? 0)}, without an immutableHash: ${String(withoutHash)}`);
    try {
      const result = await real.onBuildComplete(ctx);
      note('    onBuildComplete: returned');
      readBundle(ctx.projectDir);
      return result;
    } catch (error) {
      const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
      note(`    onBuildComplete: threw ${text}`.slice(0, 3000));
      throw error;
    }
  },
};
