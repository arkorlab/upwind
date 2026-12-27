import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { skewed } from '../src/clock.ts';
import type { Decision } from '../src/ledger.ts';
import { HOUR, MINUTE, SECOND, USD } from '../src/money.ts';
import { ACCOUNT, RATE, Rig, START } from '../src/rig.ts';

const CENT = USD / 100;
/** The most one session can be charged for after its last renewal: a lease and its grace. */
const LEASE_AND_GRACE = 6 * MINUTE;

function minutes(rig: Rig, id = 'a'): number {
  return rig.provider.ranMs(id) / MINUTE;
}

describe('the budget runs out during a session', () => {
  it('warns, saves the state, stops the machine and charges no more than there was', async () => {
    const rig = new Rig({ credit: 20 * CENT });
    await rig.start('a');
    await rig.clock.advance(HOUR);

    const kinds = rig.notices.map(({ kind }) => kind);
    assert.equal(kinds[0], 'ending soon');
    assert.deepEqual(rig.notices.at(-1), {
      kind: 'stopping',
      why: 'prepaid balance',
      checkpoint: 'checkpoint of a',
    });
    assert.equal(rig.ledger.session('a')?.checkpoint, 'checkpoint of a');
    assert.ok(minutes(rig) > 18 && minutes(rig) <= 19, `it ran ${String(minutes(rig))} minutes`);
    const { charged, held, provider } = rig.bill();
    assert.ok(charged <= 20 * CENT);
    assert.equal(held, 0);
    assert.ok(provider - charged <= 1);
  });

  it('goes on when the owner adds money after the warning', async () => {
    const rig = new Rig({ credit: 20 * CENT });
    await rig.start('a');
    while (rig.notices.length === 0) {
      await rig.clock.advance(MINUTE);
    }
    rig.ledger.addCredit('second payment', ACCOUNT, 60 * CENT);
    await rig.clock.advance(30 * MINUTE);
    assert.equal(rig.ledger.session('a')?.state, 'open');
  });

  it('shares what is left between sessions without going over', async () => {
    const rig = new Rig({ credit: USD });
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      await rig.start(id);
    }
    await rig.clock.advance(3 * HOUR);
    const { charged, held } = rig.bill();
    assert.equal(rig.ledger.unsettled().length, 0);
    assert.equal(held, 0);
    assert.ok(charged > 0.9 * USD && charged <= USD);
  });

  it('stops for idleness and for the maximum duration without waiting for the budget', async () => {
    const rig = new Rig({ credit: 100 * USD });
    await rig.start('long', { maxDurationMs: 20 * MINUTE });
    await rig.clock.advance(HOUR);
    assert.ok(minutes(rig, 'long') > 19 && minutes(rig, 'long') <= 20);
    rig.idleMs = 30 * MINUTE;
    await rig.start('idle');
    await rig.clock.advance(HOUR);
    assert.ok(minutes(rig, 'idle') < 1);
    assert.equal(rig.ledger.session('idle')?.endReason, 'idle');
    assert.equal(rig.ledger.session('idle')?.checkpoint, 'checkpoint of idle');
  });
});

describe('a session whose maximum is shorter than a lease', () => {
  for (const maximum of [1, 2, 4]) {
    it(`runs its ${String(maximum)} minutes, and saves its state inside them`, async () => {
      const rig = new Rig({ credit: 10 * USD });
      await rig.start('a', { maxDurationMs: maximum * MINUTE });
      await rig.clock.advance(HOUR);
      assert.equal(rig.provider.ranMs('a'), maximum * MINUTE - 28 * SECOND);
      assert.equal(rig.ledger.session('a')?.checkpoint, 'checkpoint of a');
    });
  }
});

describe('the network between the worker and the controller', () => {
  it('may fail for less than a lease without the session ending', async () => {
    const rig = new Rig({ credit: 10 * USD });
    await rig.start('a');
    await rig.clock.advance(10 * MINUTE);
    rig.online = false;
    await rig.clock.advance(3 * MINUTE);
    rig.online = true;
    await rig.clock.advance(30 * MINUTE);
    assert.equal(rig.ledger.session('a')?.state, 'open');
  });

  it('stops the machine from the inside when it stays down, with nothing else left running', async () => {
    const rig = new Rig({ credit: 10 * USD });
    await rig.start('a');
    await rig.clock.advance(10 * MINUTE);
    rig.online = false;
    rig.supervised = false;
    await rig.clock.advance(HOUR);
    assert.ok(minutes(rig) > 13 && minutes(rig) <= 15, `it ran ${String(minutes(rig))} minutes`);
    rig.supervised = true;
    await rig.clock.advance(MINUTE);
    assert.equal(rig.ledger.session('a')?.checkpoint, 'checkpoint of a');
    assert.equal(rig.bill().held, 0);
  });

  it('counts a lease from before the question, so slow answers and a wrong clock are safe', async () => {
    const rig = new Rig({ credit: 10 * USD });
    rig.workerClock = skewed(rig.clock, -7 * HOUR);
    rig.transport = async (ask) => {
      const answer = ask();
      await rig.clock.sleep(4 * SECOND);
      return answer;
    };
    await rig.start('a');
    await rig.clock.advance(10 * MINUTE);
    assert.equal(rig.ledger.session('a')?.state, 'open');
    rig.online = false;
    rig.supervised = false;
    const leaseEndsAt = rig.ledger.session('a')?.leaseEndsAt ?? 0;
    await rig.clock.advance(HOUR);
    // It drains for the last 30 seconds of its lease, of which the save takes two.
    assert.ok(START + rig.provider.ranMs('a') <= leaseEndsAt - 28 * SECOND);
  });

  it('may deliver a request twice, or lose its answer, without reserving twice', async () => {
    const rig = new Rig({ credit: 10 * USD });
    const twice = (ask: () => Decision): Decision => {
      ask();
      return ask();
    };
    twice(() => rig.ledger.open(rig.request('a'), START));
    assert.equal(rig.ledger.session('a')?.reserved, 6 * CENT);
    twice(() => rig.ledger.renew('a', 0, START + 2 * MINUTE));
    assert.equal(rig.ledger.session('a')?.reserved, 8 * CENT);
  });
});

describe('metering', () => {
  it('keeps the reservation while usage is late, so that nobody else can spend it', async () => {
    const rig = new Rig({ credit: 20 * CENT, faults: { meteringDelayMs: 24 * HOUR } });
    await rig.start('a');
    await rig.clock.advance(HOUR);
    assert.equal(rig.ledger.session('a')?.state, 'settling');
    assert.deepEqual(rig.ledger.totals(ACCOUNT), { captured: 0, held: 20 * CENT });
    assert.equal((await rig.start('b')).granted, false);
    await rig.clock.advance(24 * HOUR);
    const { charged, held, provider } = rig.bill();
    assert.equal(held, 0);
    assert.ok(charged > 18 * CENT && provider - charged <= 1);
  });

  it('charges the same for usage told once and for usage told twice, backwards', async () => {
    const run = async (meteringRepeats: boolean): Promise<number> => {
      const rig = new Rig({ credit: 20 * CENT, faults: { meteringRepeats } });
      await rig.start('a');
      await rig.clock.advance(HOUR);
      return rig.bill().charged;
    };
    assert.equal(await run(true), await run(false));
  });

  it('charges overlapping records once, and nothing after a session is settled', () => {
    const rig = new Rig({ credit: USD });
    const { ledger } = rig;
    ledger.open(rig.request('a'), START);
    const record = (from: number, to: number, final = false): void => {
      ledger.recordUsage('a', [{ start: START + from * MINUTE, end: START + to * MINUTE, final }]);
    };
    record(0, 2);
    record(1, 3);
    record(0, 2);
    assert.equal(ledger.totals(ACCOUNT).captured, 3 * CENT);
    ledger.confirmStopped('a', { ran: true, checkpoint: null });
    record(0, 4, true);
    assert.deepEqual(ledger.totals(ACCOUNT), { captured: 4 * CENT, held: 0 });
    record(4, 600);
    assert.deepEqual(ledger.totals(ACCOUNT), { captured: 4 * CENT, held: 0 });
  });
});

describe('machines that do not stop', () => {
  it('stops the machine of a worker that crashed', async () => {
    const rig = new Rig({ credit: 10 * USD });
    await rig.start('a');
    await rig.clock.advance(10 * MINUTE);
    rig.workers = false;
    await rig.clock.advance(HOUR);
    assert.ok(minutes(rig) <= 15.5, `it ran ${String(minutes(rig))} minutes`);
    const { charged, held, provider } = rig.bill();
    assert.equal(held, 0);
    assert.ok(provider - charged <= 1);
    assert.equal(rig.ledger.session('a')?.checkpoint, null);
  });

  it('stops it when the meter cannot be read, and keeps the reservation until it can', async () => {
    const rig = new Rig({ credit: 10 * USD, faults: { meteringFails: true } });
    await rig.start('a');
    rig.workers = false;
    await rig.clock.advance(HOUR);
    assert.ok(minutes(rig) <= 5.5, `it ran ${String(minutes(rig))} minutes`);
    assert.ok(rig.bill().held > 0);
    rig.provider.faults.meteringFails = false;
    await rig.clock.advance(MINUTE);
    assert.equal(rig.bill().held, 0);
  });

  it('leaves a session alone that renewed while the provider was answering', async () => {
    const rig = new Rig({ credit: 10 * USD });
    rig.workers = false;
    rig.supervised = false;
    await rig.start('a');
    await rig.clock.advance(4 * MINUTE);
    const describeNow = rig.provider.describe.bind(rig.provider);
    const usageNow = rig.provider.usage.bind(rig.provider);
    rig.provider.describe = async (name) => {
      await rig.clock.sleep(90 * SECOND);
      return describeNow(name);
    };
    rig.provider.usage = async (name) => {
      await rig.clock.sleep(90 * SECOND);
      return usageNow(name);
    };
    const sweep = rig.supervisor.sweep();
    assert.equal(rig.ledger.renew('a', 0, rig.clock.now()).granted, true);
    await rig.clock.advance(4 * MINUTE);
    assert.deepEqual(await sweep, []);
    assert.equal(rig.ledger.session('a')?.state, 'open');
    assert.deepEqual(await rig.provider.listRunning(), ['a']);
  });

  it('charges no more than the lease when stopping fails for an hour, and loses the rest itself', async () => {
    const rig = new Rig({ credit: 10 * USD, faults: { stop: 'fails', powerOffFails: true } });
    await rig.start('a');
    await rig.clock.advance(10 * MINUTE);
    rig.online = false;
    await rig.clock.advance(HOUR);
    assert.equal(rig.ledger.session('a')?.state, 'stopping');
    rig.provider.faults.stop = 'lost';
    await rig.clock.advance(MINUTE);
    assert.equal(rig.ledger.session('a')?.state, 'closed');
    const { charged, held, provider } = rig.bill();
    assert.equal(held, 0);
    assert.ok(charged <= ((10 * MINUTE + LEASE_AND_GRACE) * RATE) / HOUR);
    assert.ok(provider > 70 * CENT);
  });

  it('is stopped by the provider when the worker and everything here is gone', async () => {
    const rig = new Rig({ credit: 20 * CENT, faults: { stop: 'fails' } });
    rig.workers = false;
    rig.supervised = false;
    await rig.start('a', { maxDurationMs: 2 * HOUR });
    await rig.clock.advance(24 * HOUR);
    assert.equal(rig.provider.ranMs('a'), 2 * HOUR + 30 * SECOND);
    rig.supervised = true;
    await rig.clock.advance(MINUTE);
    const { charged, provider } = rig.bill();
    assert.ok(charged <= 6 * CENT);
    assert.ok(provider > 120 * CENT);
  });

  it('finds a machine whose creation was not answered', async () => {
    const rig = new Rig({ credit: USD, faults: { create: 'lost' } });
    rig.workers = false;
    await rig.start('a');
    await rig.clock.advance(10 * MINUTE);
    assert.ok(minutes(rig) > 0 && minutes(rig) <= 5.5);
    assert.equal(rig.ledger.session('a')?.state, 'closed');
  });

  it('stops a machine created after its session was given up, and charges nothing for it', async () => {
    const rig = new Rig({ credit: USD, faults: { createDelayMs: 20 * MINUTE + 5 * SECOND } });
    rig.workers = false;
    await rig.start('a');
    await rig.clock.advance(HOUR);
    assert.ok(minutes(rig) > 0 && minutes(rig) <= 0.5);
    assert.equal(rig.bill().charged, 0);
    assert.equal(rig.ledger.balance(ACCOUNT), USD);
  });
});
