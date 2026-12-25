import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { inflatedAtLoad } from '../src/gunzip-at-load.ts';

const CARRIED = 'what the package carries';
const GZIP = new Uint8Array(gzipSync(CARRIED));

/** The line, as `@shikijs/engine-oniguruma` 4 publishes it and as a minifier writes it. */
const PUBLISHED = `new Response(
  new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"))
).bytes()`;
const MINIFIED =
  'new Response(new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"))).bytes()';

/** A `Response` that cannot be made, as none can be read while workerd loads a module. */
function Refused(): never {
  throw new Error('Disallowed operation called within global scope');
}

/** What `source` comes to once the build has been over it, `binary` being what it reads. */
async function evaluated(source: string, binary: unknown, response: unknown): Promise<unknown> {
  const rewritten = inflatedAtLoad(source)?.toString();
  if (rewritten === undefined) throw new Error('The line was left as it is');
  const context = {
    ArrayBuffer,
    Blob,
    DecompressionStream,
    Promise,
    Response: response,
    Uint8Array,
    binary,
    process,
  };
  // eslint-disable-next-line sonarjs/code-eval -- evaluate the line the build wrote, not application code.
  const value: unknown = await runInNewContext(rewritten, context);
  return value instanceof Uint8Array ? new TextDecoder().decode(value) : value;
}

describe('a package that inflates what it carries by a stream', () => {
  it.each([
    ['as published', PUBLISHED],
    ['minified', MINIFIED],
  ])('inflates bytes without a stream, %s', async (_name, line) => {
    await expect(evaluated(line, GZIP, Refused)).resolves.toBe(CARRIED);
    await expect(evaluated(line, GZIP.buffer, Refused)).resolves.toBe(CARRIED);
  });

  it('writes one way of reading in place of the line, and leaves what is around it', () => {
    const source = `const wasmBinaryPromise = ${PUBLISHED};\nexport { wasmBinaryPromise };`;
    const rewritten = inflatedAtLoad(source)?.toString() ?? '';

    expect(rewritten.startsWith('const wasmBinaryPromise = new Promise(')).toBe(true);
    expect(rewritten.endsWith(');\nexport { wasmBinaryPromise };')).toBe(true);
    expect(rewritten.split('gunzipSync(binary)')).toHaveLength(2);
  });

  it('rejects what is no gzip, for the catch that follows the line to hear of', async () => {
    const line = `${MINIFIED}.catch(() => 'not gzip')`;

    await expect(evaluated(line, new Uint8Array([1, 2, 3]), Refused)).resolves.toBe('not gzip');
  });

  it('reads what is not bytes as the line was written', async () => {
    await expect(evaluated(MINIFIED, new Blob([GZIP]), Response)).resolves.toBe(CARRIED);
  });

  it('begins a statement where the line did, in code without semicolons', async () => {
    const source = `let seen\nconst mark = () => { seen = 'marked' }\nmark()\n${MINIFIED}.then(() => seen)`;

    await expect(evaluated(source, GZIP, Refused)).resolves.toBe('marked');
  });

  it.each([
    ['another format', MINIFIED.replace('gzip', 'deflate')],
    [
      'a stream of another making',
      'new Response(file.stream().pipeThrough(new DecompressionStream("gzip"))).bytes()',
    ],
    ['what is read otherwise', MINIFIED.replace('.bytes()', '.arrayBuffer()')],
  ])('leaves alone %s', (_name, source) => {
    expect(inflatedAtLoad(source)).toBeUndefined();
  });
});
