import assert from 'node:assert/strict';

/* eslint-disable @typescript-eslint/require-await -- async fixture callbacks stand in for provider I/O. */
/* eslint-disable unicorn/no-keyword-prefix -- classExport describes the provider contract. */
import { describe, it } from 'vitest';

import { prepareOwner, type Intent, type Inventory } from './reconcile.ts';
const intent: Intent = {
  owner: 'logical-project/binding',
  classExport: 'UpwindDurableObject',
  operationId: 'op1',
};
const owned: Inventory = {
  kind: 'present',
  owner: intent.owner,
  classExport: intent.classExport,
  storage: 'sqlite',
};
const absent: Inventory = { kind: 'absent' };
const unknown: Inventory = { kind: 'unknown' };
async function scenario(
  reads: Inventory[],
  options: { previous?: boolean; lostResponse?: boolean; journalFailure?: boolean } = {},
) {
  const ops: string[] = [];
  const result = await prepareOwner(
    intent,
    options.previous === true
      ? { kind: 'previous-attempt' }
      : {
          kind: 'fresh',
          async recordAttempt(id) {
            ops.push(`record:${id}`);
            if (options.journalFailure === true) throw new Error('journal');
          },
        },
    async () => {
      ops.push('read');
      return reads.shift() ?? unknown;
    },
    async () => {
      ops.push('create');
      if (options.lostResponse === true) throw new Error('lost response');
    },
  );
  return { result, ops };
}

function unexpected(): Promise<never> {
  return Promise.reject(new Error('unexpected call'));
}

describe('owner retry review', () => {
  it('first creation records before issuing and proves ownership by readback', async () => {
    const s = await scenario([absent, owned]);
    assert.deepEqual(s.ops, ['read', 'record:op1', 'create', 'read']);
    assert.equal(s.result.kind, 'ready');
  });

  it('provider applied write but response vanished', async () => {
    const s = await scenario([absent, owned], { lostResponse: true });
    assert.equal(s.result.kind, 'ready');
    assert.equal(s.ops.filter((x) => x === 'create').length, 1);
  });

  it('lost response with absent or unavailable read never permits release', async () => {
    for (const readback of [absent, unknown]) {
      assert.equal(
        (await scenario([absent, readback], { lostResponse: true })).result.kind,
        'hold',
      );
    }
  });

  it('retry after durable attempt is read-only, even on absence', async () => {
    for (const readback of [absent, unknown, owned]) {
      const s = await scenario([readback], { previous: true });
      assert.deepEqual(s.ops, ['read']);
      assert.equal(s.result.kind, readback === owned ? 'ready' : 'hold');
    }
  });

  it('external owner, wrong export, or wrong storage is not adopted', async () => {
    for (const state of [
      { ...owned, owner: 'external' },
      { ...owned, storage: 'legacy-kv' },
      { ...owned, classExport: 'Other' },
    ]) {
      const s = await scenario([state]);
      assert.deepEqual(s.ops, ['read']);
      assert.deepEqual(s.result, { kind: 'hold', reason: 'incompatible' });
    }
  });

  it('unreadable initial inventory and journal failure block create', async () => {
    assert.deepEqual((await scenario([unknown])).ops, ['read']);
    assert.deepEqual((await scenario([absent], { journalFailure: true })).ops, [
      'read',
      'record:op1',
    ]);
  });

  it('unavailable reservation never even probes provider', async () => {
    assert.deepEqual(await prepareOwner(intent, { kind: 'unavailable' }, unexpected, unexpected), {
      kind: 'hold',
      reason: 'busy',
    });
  });
});
