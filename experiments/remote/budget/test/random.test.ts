import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { HOUR, MINUTE, USD } from '../src/money.ts';
import { ACCOUNT, Rig } from '../src/rig.ts';

const CENT = USD / 100;

describe('everything at once', () => {
  it('never charges or reserves past a cap, in 200 random runs', async () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const random = randomFrom(seed);
      const chance = (p: number): boolean => random() < p;
      const credit = Math.floor((0.1 + random()) * USD);
      const limit = Math.floor((0.1 + random()) * USD);
      const rig = new Rig({
        credit,
        faults: {
          createDelayMs: random() * 8 * MINUTE,
          meteringDelayMs: random() * HOUR,
          meteringRepeats: chance(0.5),
        },
      });
      rig.ledger.setLimit(ACCOUNT, 'account', '', limit);
      const cap = Math.min(credit, limit);
      for (let step = 0; step < 60; step += 1) {
        if (chance(0.3)) {
          await rig.start(`s${String(step)}`, { retention: chance(0.5) ? 2 * CENT : 0 });
        }
        rig.online = chance(0.7);
        rig.supervised = chance(0.8);
        rig.workers = chance(0.8);
        rig.provider.faults.create = chance(0.2) ? 'lost' : 'ok';
        rig.provider.faults.stop = chance(0.5) ? 'ok' : chance(0.5) ? 'fails' : 'lost';
        rig.provider.faults.powerOffFails = chance(0.2);
        rig.provider.faults.meteringFails = chance(0.2);
        await rig.clock.advance(random() * 5 * MINUTE);
        const { charged, held } = rig.bill();
        assert.ok(charged + held <= cap, `seed ${String(seed)}: ${String(charged + held)}`);
      }
      // Once everything works again, everything is stopped and nothing stays reserved.
      Object.assign(rig, { online: true, supervised: true, workers: true });
      Object.assign(rig.provider.faults, {
        create: 'ok',
        stop: 'ok',
        powerOffFails: false,
        meteringFails: false,
      });
      await rig.clock.advance(3 * HOUR);
      assert.deepEqual(await rig.provider.listRunning(), [], `seed ${String(seed)}`);
      assert.equal(rig.bill().held, 0, `seed ${String(seed)}`);
      rig.ledger.close();
    }
  });
});

/** The same numbers for the same seed (mulberry32), so that a failure can be run again. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}
