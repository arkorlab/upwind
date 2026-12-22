// Temporary, for the review of pull request 785. Stands in front of the built adapter: records the
// output names Next.js handed over with a `\` in them, optionally rewrites them with `/`, and then
// calls the real adapter, so a Windows build can be followed past the first name it refuses.
import { appendFileSync } from 'node:fs';

import real from './index.real.js';

export * from './index.real.js';

const LOG = process.env.PROBE_LOG;
const NORMALIZE = process.env.PROBE_NORMALIZE === '1';
const KEYS = ['id', 'pathname', 'parentOutputId'];
const SHOWN = 80;

function note(line) {
  if (LOG !== undefined) appendFileSync(LOG, `${line}\n`);
}

export default {
  ...real,
  async onBuildComplete(ctx) {
    const seen = [];
    for (const [kind, value] of Object.entries(ctx.outputs ?? {})) {
      const list = Array.isArray(value) ? value : value ? [value] : [];
      for (const output of list) {
        for (const key of KEYS) {
          const name = output?.[key];
          if (typeof name !== 'string' || !name.includes('\\')) continue;
          seen.push(`${kind}.${key} = ${name}`);
          if (NORMALIZE) {
            try {
              output[key] = name.replaceAll('\\', '/');
            } catch (error) {
              note(`    could not rewrite ${kind}.${key}: ${String(error)}`);
            }
          }
        }
      }
    }
    note(`== ${ctx.projectDir}: ${String(seen.length)} output name(s) with a backslash`);
    for (const line of seen.slice(0, SHOWN)) note(`    ${line}`);
    try {
      const result = await real.onBuildComplete(ctx);
      note('    onBuildComplete: returned');
      return result;
    } catch (error) {
      note(`    onBuildComplete: threw ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`.slice(0, 6000));
      throw error;
    }
  },
};
