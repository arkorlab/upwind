import { toBase64 } from '@stayingupwind/core/util';
import { MAX_DATA_KEY_LENGTH } from '@stayingupwind/host/cache';
import { describe, expect, it } from 'vitest';

import { sentKeyOf } from '../src/function/entry-identity.ts';
import { functionCache } from './support/function-cache.ts';

/**
 * Keys as long as Next.js makes them of the arguments of a `use cache` function, through the client
 * a Function is given, the gateway, the scope's object and KV.
 */

const COPIES = 'long-keys';
/** What comes before the arguments: the build, the function, and where the arguments begin. */
const LONG = `["build","function",[["${'記'.repeat(MAX_DATA_KEY_LENGTH)}`;

function read(key: string) {
  return { key, kind: 'data:use-cache' as const, handler: 'default' };
}

function write(key: string, value: string) {
  return {
    key,
    entry: {
      kind: 'data:use-cache' as const,
      handler: 'default',
      tags: [],
      stale: 0,
      timestamp: Date.now() - 1000,
      expire: 600,
      revalidate: 60,
    },
    valueBase64: toBase64(new TextEncoder().encode(value)),
  };
}

function valueOf(value: string) {
  return { value: { kind: 'inline', base64: toBase64(new TextEncoder().encode(value)) } };
}

describe('a value under a key longer than a gateway takes', () => {
  it('is kept, and answers each kind of read of that key', async () => {
    const { host } = await functionCache(COPIES);

    await host.setData(write(LONG, 'kept'));

    await expect(host.getData(read(LONG))).resolves.toMatchObject(valueOf('kept'));
    await expect(host.getNewerData?.(read(LONG), 0)).resolves.toMatchObject(valueOf('kept'));
  });

  it('is not the value of another such key, however late the two differ', async () => {
    const { host } = await functionCache(COPIES);
    const keys = ['a', 'b', '\u{D800}', '\u{D801}', '\u{FFFD}'].map((last) => `${LONG}${last}`);

    for (const [index, key] of keys.entries()) {
      await host.setData(write(key, String(index)));
    }
    const values = await Promise.all(
      keys.map(async (key) => await host.getNewerData?.(read(key), 0)),
    );

    expect(values).toMatchObject(keys.map((_, index) => valueOf(String(index))));
  });

  it('is not the value of the key it is sent under', async () => {
    const { host } = await functionCache(COPIES);
    await host.setData(write(LONG, 'kept'));

    const sent = sentKeyOf(LONG);

    expect(sent).toMatch(/^sha256-utf16:[0-9a-f]{64}$/u);
    await expect(host.getData(read(sent))).resolves.toBeUndefined();
  });
});
