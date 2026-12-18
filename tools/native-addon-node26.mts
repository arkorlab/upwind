/**
 * CI copy only: the fixed upstream addon of 16.4.3 to 16.4.6 predates Node 26's V8 API removal.
 * 16.5.0's, which 16.5.1 and 16.5.2 publish too, reads the current isolate itself, and is built as
 * it is.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ORIGINAL = '2436d072feb14ad567e0abfe4309d2a02ac7b837';
const CURRENT = 'd3544e5a92e107fe818a4f3989ed988d5e3e847b';
const BEFORE = 'context->GetIsolate()';
const AFTER = 'v8::Isolate::GetCurrent()';

function blob(source: Buffer): string {
  // eslint-disable-next-line sonarjs/hashing -- Git blob identity must use Git's SHA-1 format; this is not a signature or credential hash.
  return createHash('sha1').update(`blob ${source.length}\0`).update(source).digest('hex');
}

export async function prepareNode26Addon(directory: string, version: string): Promise<void> {
  if (
    version !== '26.13.0' &&
    version !== '26.13.1' &&
    version !== '26.15.0' &&
    version !== '26.15.1'
  )
    return;
  const file = path.join(directory, 'native-addon/addon.cc');
  const original = await readFile(file);
  if (blob(original) === CURRENT) return;
  assert.equal(blob(original), ORIGINAL, 'Node 26 compatibility requires the fixed upstream addon');
  const source = original.toString('utf8');
  assert.equal(source.split(BEFORE).length, 2, 'The fixed V8 context call must occur once');
  const updated = Buffer.from(source.replace(BEFORE, () => AFTER));
  await writeFile(file, updated);
  console.log(
    JSON.stringify({
      kind: 'native-next-node-api-compatibility',
      profile: 'node26-current-isolate-v1',
      nodeVersion: version,
      file: 'native-addon/addon.cc',
      originalBlob: ORIGINAL,
      compiledSourceBlob: blob(updated),
      before: BEFORE,
      after: AFTER,
    }),
  );
}
