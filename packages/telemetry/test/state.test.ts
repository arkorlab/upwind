import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ensureIdentity, readState, saveChoice, statePath, updateState } from '../src/state.ts';

describe('the state file', () => {
  const temp = { file: '' };

  beforeEach(async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-telemetry-state-'));
    temp.file = statePath(directory);
  });

  afterEach(async () => {
    await rm(path.dirname(temp.file), { recursive: true, force: true });
  });

  it('makes an identity once, with a project salt that is not the ID events carry', () => {
    const first = ensureIdentity(temp.file);
    const second = ensureIdentity(temp.file);

    expect(first.created).toBe(true);
    expect(second).toStrictEqual({ ...first, created: false });
    expect(first.projectSalt).not.toBe(first.anonymousId);
  });

  it('keeps a refusal saved by another command while this one makes its identity', () => {
    saveChoice(temp.file, false);
    ensureIdentity(temp.file);

    expect(readState(temp.file)).toMatchObject({ enabled: false });
  });

  it('takes a choice it cannot read for a refusal, and no file for no choice', async () => {
    expect(readState(temp.file).enabled).toBeUndefined();

    const choice = path.join(path.dirname(temp.file), 'choice.json');
    for (const written of ['{"enabled": fal', '[]', '{}', '{"enabled": "no"}']) {
      await writeFile(choice, written);

      expect(readState(temp.file).enabled).toBe(false);
    }
    await rm(choice);
    await mkdir(choice);

    expect(readState(temp.file).enabled).toBe(false);
  });

  it('cannot undo a refusal with an automatic write, however stale its view', () => {
    // Another command read the state before telemetry was turned off, and writes now — even past a
    // lock it took over wrongly. What it writes is not where the choice is.
    const stale = readState(temp.file);
    saveChoice(temp.file, false);
    updateState(temp.file, () => ({ ...stale, enabled: true, anonymousId: 'a' }));

    expect(readState(temp.file)).toMatchObject({ enabled: false, anonymousId: 'a' });
  });

  it('changes the file as it is at that moment, and replaces it whole', async () => {
    updateState(temp.file, (current) => ({ ...current, anonymousId: 'a' }));
    updateState(temp.file, (current) => ({ ...current, notifiedAt: 'then' }));

    expect(JSON.parse(await readFile(temp.file, 'utf8'))).toStrictEqual({
      anonymousId: 'a',
      notifiedAt: 'then',
    });
  });

  it('leaves the file as it was when another command holds the lock', async () => {
    await writeFile(temp.file, JSON.stringify({ anonymousId: 'a' }));
    await writeFile(`${temp.file}.lock`, '');

    expect(updateState(temp.file, () => ({ anonymousId: 'b' }))).toBeUndefined();
    expect(readState(temp.file)).toMatchObject({ anonymousId: 'a' });
  });

  it('takes over a lock a killed command left behind', async () => {
    await writeFile(`${temp.file}.lock`, '');
    const longAgo = new Date(Date.now() - 60_000);
    await utimes(`${temp.file}.lock`, longAgo, longAgo);

    expect(updateState(temp.file, (current) => ({ ...current, anonymousId: 'a' }))).toStrictEqual({
      anonymousId: 'a',
      projectSalt: undefined,
      notifiedAt: undefined,
    });
  });

  it('gives up at once on an old lock it cannot remove, rather than waiting on it forever', async () => {
    // A lock this process may not delete: a directory in its place, which no user can `rm` as a
    // file — as a lock in a directory it may read and not write would be.
    await mkdir(`${temp.file}.lock`);
    await writeFile(path.join(`${temp.file}.lock`, 'keep'), '');
    const longAgo = new Date(Date.now() - 60_000);
    await utimes(`${temp.file}.lock`, longAgo, longAgo);
    const startedAt = Date.now();

    expect(updateState(temp.file, (current) => ({ ...current, anonymousId: 'a' }))).toBeUndefined();
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  it.skipIf(process.platform === 'win32')('keeps the file its owner’s alone', async () => {
    ensureIdentity(temp.file);

    // eslint-disable-next-line no-bitwise -- the permission bits of a mode.
    expect((await stat(temp.file)).mode & 0o777).toBe(0o600);
  });
});
