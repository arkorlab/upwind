import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { toBase64 } from '@stayingupwind/core/util';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NativeAuthority } from '../../src/native/authority.ts';
import * as native from '../../src/native/limits.ts';
import * as maintenance from '../../src/native/maintenance.ts';
import * as state from '../../src/scope/state.ts';

/** A cached value, as `fetch` leaves one. */
function valueOf(key: string) {
  return {
    key,
    entry: {
      kind: 'data:fetch' as const,
      tags: [],
      stale: 0,
      timestamp: Date.now(),
      expire: 600,
      revalidate: 60,
    },
    valueBase64: toBase64(new TextEncoder().encode(key)),
  };
}

describe('native maintenance', () => {
  let authority: NativeAuthority | undefined;
  let directory: string | undefined;

  afterEach(async () => {
    await authority?.close();
    authority = undefined;
    vi.restoreAllMocks();
    vi.useRealTimers();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true });
    }
    directory = undefined;
  });

  it('retries maintenance after a synchronous scope read fails before its first await', async () => {
    vi.useFakeTimers();
    directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-native-maintenance-'));
    authority = await NativeAuthority.open({
      directory,
      scopeId: 'native-maintenance',
      buildId: 'build-test',
    });
    const read = vi.spyOn(state, 'readScope').mockImplementationOnce(() => {
      throw new Error('transient SQLite scope read failure');
    });
    const maintain = vi.spyOn(maintenance, 'maintainNativeCache');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {
      // The expected transient failure is asserted below.
    });

    await vi.advanceTimersByTimeAsync(1);

    expect(read).toHaveBeenCalledTimes(1);
    expect(maintain).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('transient SQLite scope read failure'),
    );

    await vi.advanceTimersByTimeAsync(1000);

    expect(maintain).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('says of a tag it has let go of what it said of it', async () => {
    const limits = native.nativeLimits(os.tmpdir(), undefined);
    vi.spyOn(native, 'nativeLimits').mockReturnValue({ ...limits, tagsPerScope: 2 });
    directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-native-maintenance-'));
    const cache = await NativeAuthority.open({
      directory,
      scopeId: 'native-tags',
      buildId: 'build-test',
    });
    authority = cache;
    const expire = (tag: string) => cache.invalidate({ tags: [tag], api: 'updateTag' });
    await expire('first');
    await cache.invalidate({ tags: ['first'], api: 'revalidateTag', expire: 600 });
    const said = await cache.getTags(['first', 'never']);
    await expire('second');
    await expire('third');
    const delta = await cache.tagsDelta(0);

    expect(said.tags).toMatchObject([
      { value: 'first', meaning: 'swr', history: [expect.anything(), expect.anything()] },
    ]);
    expect(delta.tags).toMatchObject([{ value: 'second' }, { value: 'third' }]);
    await expect(cache.getTags(['first', 'never'])).resolves.toStrictEqual(said);
  });

  it('makes room in a full cache by its own timer', async () => {
    const limits = native.nativeLimits(os.tmpdir(), undefined);
    vi.spyOn(native, 'nativeLimits').mockReturnValue({ ...limits, entriesPerScope: 2 });
    directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-native-maintenance-'));
    const cache = await NativeAuthority.open({
      directory,
      scopeId: 'native-room',
      buildId: 'build-test',
    });
    authority = cache;
    const write = (key: string) => cache.setData(valueOf(key));
    const read = async (key: string) =>
      (await cache.getData({ key, kind: 'data:fetch' })) !== undefined;
    await write('old');
    await write('recent');

    await expect(write('asked for')).rejects.toThrow('as many entries as it may');

    await vi.waitFor(() => write('asked for'));

    await expect(read('old')).resolves.toBe(false);
    await expect(read('recent')).resolves.toBe(true);
    await expect(read('asked for')).resolves.toBe(true);
  });

  it('keeps no file of a value a full cache refuses', async () => {
    const limits = native.nativeLimits(os.tmpdir(), undefined);
    vi.spyOn(native, 'nativeLimits').mockReturnValue({ ...limits, entriesPerScope: 1 });
    // The upkeep would make room for it, and take the files of the value held.
    vi.spyOn(maintenance, 'maintainNativeCache').mockResolvedValue();
    directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-native-maintenance-'));
    const objects = path.join(directory, 'objects');
    const filesOf = async () => {
      // The cache's own directory, in a temporary one of this test's.
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      const names = await readdir(objects);
      return names.filter((name) => !name.endsWith('.tmp'));
    };
    const cache = await NativeAuthority.open({
      directory,
      scopeId: 'native-refused',
      buildId: 'build-test',
    });
    authority = cache;
    await cache.setData(valueOf('held'));
    // Its bytes, and its record, which is written once the write has been answered.
    await vi.waitFor(async () => {
      await expect(filesOf()).resolves.toHaveLength(2);
    });

    await expect(cache.setData(valueOf('refused'))).rejects.toThrow('as many entries as it may');

    await expect(filesOf()).resolves.toHaveLength(2);
  });
});
