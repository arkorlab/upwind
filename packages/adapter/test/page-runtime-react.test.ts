import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { chunkReadsOfPageRuntime } from '../src/page-runtime-react.ts';

const RUNTIME = 'next/dist/compiled/next-server/app-page-turbo.runtime.prod.js';

/** A chunk as Turbopack writes one: a table of modules, each an id and its factory. */
function chunk(modules: Readonly<Record<number, string>>): string {
  const table = Object.entries(modules).map(([id, body]) => `${id},(e,t,r)=>{${body}}`);
  return `module.exports=[${table.join(',')}];`;
}

/** The module of the runtime, as an external a chunk declares. */
const DECLARED = `t.exports=e.x("${RUNTIME}",()=>require("${RUNTIME}"))`;
/** A module that is nothing but another. */
const REEXPORTED = 't.exports=e.r(10)';

describe('what the chunks of a middleware read of the page runtime', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'upwind-page-runtime-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  /** The answer for these chunks, each called by its place. */
  async function readsOf(...chunks: readonly string[]): Promise<string | undefined> {
    const files = chunks.map((_, place) => path.join(directory, `${String(place)}.js`));
    await Promise.all(files.map((file, place) => writeFile(file, chunks[place] ?? '')));
    const answer = await chunkReadsOfPageRuntime(files);
    return answer?.replaceAll(`${directory}${path.sep}`, '');
  }

  it('is React alone, through modules that only hand the runtime on', async () => {
    const reads = 'let n=e.r(20).vendored["react-rsc"].React;e.s(["react",0,n])';

    await expect(
      readsOf(chunk({ 10: DECLARED }), chunk({ 20: REEXPORTED, 30: reads })),
    ).resolves.toBeUndefined();
  });

  it('is more where anything else of it is read', async () => {
    await expect(
      readsOf(chunk({ 10: DECLARED }), chunk({ 30: 'let n=e.r(10).renderToHTML;n()' })),
    ).resolves.toBe(
      '1.js reads more of the page runtime (module 10) than vendored["react-rsc"].React',
    );
    await expect(readsOf(chunk({ 10: `require("${RUNTIME}")` }))).resolves.toBe(
      '0.js names the page runtime other than in the external a module of its table declares',
    );
  });

  it('is not known where a chunk cannot be read', async () => {
    await expect(readsOf(chunk({ 10: DECLARED }), 'module.exports=[')).resolves.toMatch(
      /^1\.js cannot be read: /u,
    );
  });

  it('is nothing where no chunk names it, which takes no parser to tell', async () => {
    // One the parser would refuse: it is not handed over.
    await expect(readsOf(chunk({ 10: 't.exports=1' }), 'module.exports=[')).resolves.toBe(
      'no server chunk declares the page runtime',
    );
  });
});
