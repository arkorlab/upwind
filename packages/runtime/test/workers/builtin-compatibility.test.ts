import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';
import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { installBoundContexts } from '../../src/bound-contexts.ts';
import { installBuiltinArguments } from '../../src/builtin-arguments.ts';

/**
 * Where workerd's built-ins ask for more than Node.js's do, run inside workerd: what each would have
 * thrown is what the packages named in the two modules failed with.
 */

describe('installBuiltinArguments', () => {
  beforeAll(installBuiltinArguments);

  it.each([
    ['utf8', 'día', 4],
    ['latin1', 'dia', 3],
    ['ascii', 'dia', 3],
    ['hex', 'ff00', 2],
    ['base64', 'ZGlh', 3],
    ['base64url', 'ZGlh', 3],
    ['ucs2', 'dia', 6],
  ] as const)('writes %s from an offset to the end of the buffer', (encoding, text, length) => {
    type Method = (this: Buffer, ...args: (string | number)[]) => string | number;
    const buffer = Buffer.alloc(16);
    const methods = Buffer.prototype as unknown as Readonly<Record<string, Method>>;
    const write = methods[`${encoding}Write`];
    const slice = methods[`${encoding}Slice`];

    expect(write?.call(buffer, text, 8)).toBe(length);
    expect(slice?.call(buffer, 8, 8 + length)).toBe(text);
    expect(slice?.call(buffer, 8)).toBe(buffer.toString(encoding, 8));
    expect(slice?.call(buffer)).toBe(buffer.toString(encoding));
    // Two bytes of it, where a length is given.
    expect(write?.call(Buffer.alloc(16), text, 8, 2)).toBeLessThanOrEqual(2);
  });

  it('takes a string given to a cipher without an encoding for UTF-8', () => {
    const key = Buffer.alloc(32, 1);
    const iv = Buffer.alloc(12, 2);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update('naïve text'), cipher.final()]);
    // An encoding that is named is the one the text is read in.
    const named = createCipheriv('aes-256-gcm', key, iv);
    const same = Buffer.concat([named.update('bmHDr3ZlIHRleHQ=', 'base64'), named.final()]);
    const decipher = createDecipheriv('aes-256-gcm', key, iv).setAuthTag(cipher.getAuthTag());
    const decrypted = decipher.update(encrypted, undefined, 'utf8') + decipher.final('utf8');

    expect(decrypted).toBe('naïve text');
    expect(same).toStrictEqual(encrypted);
  });
});

describe('installBoundContexts', () => {
  const visitor = new AsyncLocalStorage<string>();
  const read = (): string | undefined => visitor.getStore();

  beforeAll(installBoundContexts);

  it('runs what is bound in the context it was bound in', () => {
    const kept = visitor.run('first', () => {
      return {
        bound: AsyncResource.bind(read),
        stored: AsyncLocalStorage.bind(read),
        snapshot: AsyncLocalStorage.snapshot(),
        resource: new AsyncResource('test'),
      };
    });
    const seen = visitor.run('second', () => {
      return [
        kept.bound(),
        kept.stored(),
        kept.snapshot(read),
        kept.resource.runInAsyncScope(read),
        kept.resource.bind(read)(),
        read(),
      ];
    });

    expect(seen).toStrictEqual(['first', 'first', 'first', 'first', 'first', 'second']);
  });

  it('passes on what it is called on and with, and what the function throws', () => {
    interface Sum {
      readonly base: number;
    }
    function add(this: Sum, more: number): number {
      if (more < 0) throw new RangeError('less than none');
      return this.base + more;
    }
    const bind = AsyncResource.bind.bind(AsyncResource) as (
      run: typeof add,
      type?: string,
      on?: Sum,
    ) => typeof add;
    const bound = bind(add);
    const boundTo = bind(add, 'test', { base: 40 });
    const resource = new AsyncResource('test');

    expect(boundTo.call({ base: 1 }, 2)).toBe(42);
    expect(bound.call({ base: 10 }, 2)).toBe(12);
    expect(resource.runInAsyncScope(add, { base: 1 }, 2)).toBe(3);
    expect(AsyncLocalStorage.snapshot()((left: number, right: number) => left * right, 6, 7)).toBe(
      42,
    );
    expect(() => bound.call({ base: 1 }, -1)).toThrow(RangeError);
    expect(() => resource.runInAsyncScope(add, { base: 1 }, -1)).toThrow(RangeError);
  });
});
