import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { HOUR, MINUTE, SECOND, USD } from '../src/money.ts';
import { ACCOUNT, RATE, Rig, START } from '../src/rig.ts';

const CENT = USD / 100;
/** A first lease of five minutes and its minute of grace, at a cent a minute. */
const FIRST_LEASE = 6 * CENT;

function openInProcess(...args: string[]): Promise<string> {
  return new Promise((resolve) => {
    // The exit code is not asked for: one of these kills itself.
    execFile(
      process.execPath,
      [path.join(import.meta.dirname, 'open-in-process.ts'), ...args],
      (_error, stdout) => {
        resolve(stdout);
      },
    );
  });
}

async function withFile(body: (file: string) => Promise<void>): Promise<void> {
  const directory = mkdtempSync(path.join(tmpdir(), 'remote-budget-'));
  try {
    await body(path.join(directory, 'ledger.db'));
  } finally {
    rmSync(directory, { recursive: true });
  }
}

describe('several agents at the last of the budget', () => {
  it('grants what fits and no more to 16 processes that ask at the same moment', async () => {
    await withFile(async (file) => {
      const rig = new Rig({ credit: 5 * FIRST_LEASE, file });
      const at = String(Date.now() + 3000);
      const answers = await Promise.all(
        Array.from({ length: 16 }, (_, n) => openInProcess(file, `agent-${String(n)}`, at)),
      );
      assert.equal(answers.filter((answer) => answer === 'granted').length, 5);
      assert.equal(answers.filter((answer) => answer === 'budget').length, 11);
      assert.equal(rig.ledger.balance(ACCOUNT), 0);
      rig.ledger.close();
    });
  });

  it('gives the money back when the process that reserved it is killed before it creates anything', async () => {
    await withFile(async (file) => {
      const rig = new Rig({ credit: FIRST_LEASE, file });
      assert.equal(await openInProcess(file, 'agent', '0', 'die'), 'granted');
      assert.equal(rig.ledger.balance(ACCOUNT), 0);
      await rig.clock.advance(6 * MINUTE);
      assert.equal(rig.ledger.session('agent')?.state, 'closed');
      assert.equal(rig.ledger.balance(ACCOUNT), FIRST_LEASE);
      rig.ledger.close();
    });
  });
});

describe('caps', () => {
  it('holds the account, project, agent and session to a cap each, and names the one in the way', () => {
    const rig = new Rig({ credit: 100 * USD });
    rig.ledger.setLimit(ACCOUNT, 'agent', 'busy', FIRST_LEASE);
    rig.ledger.setLimit(ACCOUNT, 'project', 'web', 2 * FIRST_LEASE);
    rig.ledger.setLimit(ACCOUNT, 'account', '', 3 * FIRST_LEASE);
    const ask = (id: string, more: object): string => {
      const answer = rig.ledger.open(rig.request(id, more), START);
      return answer.granted ? 'granted' : (answer.limitedBy ?? answer.reason);
    };
    assert.equal(ask('1', { agent: 'busy' }), 'granted');
    assert.equal(ask('2', { agent: 'busy' }), 'agent limit');
    assert.equal(ask('3', { agent: 'other' }), 'granted');
    assert.equal(ask('4', { agent: 'third' }), 'project limit');
    assert.equal(ask('5', { agent: 'third', project: 'docs' }), 'granted');
    assert.equal(ask('6', { agent: 'fourth', project: 'api' }), 'account limit');
    rig.ledger.setLimit(ACCOUNT, 'account', '', 100 * USD);
    assert.equal(ask('7', { project: 'free', maxSpend: CENT }), 'session maximum');
  });

  it('counts a session that runs past the end of a month against each month for its own part', async () => {
    const midnight = Date.UTC(2027, 1, 1);
    const rig = new Rig({ credit: 100 * USD, start: midnight - 10 * MINUTE });
    rig.ledger.setLimit(ACCOUNT, 'account', '', 30 * CENT);
    await rig.start('a');
    await rig.clock.advance(2 * HOUR);
    // Ten minutes of January, then thirty cents of February, less the minute of grace.
    const ran = rig.provider.ranMs('a');
    assert.ok(ran > 37 * MINUTE && ran <= 40 * MINUTE, `it ran ${String(ran / MINUTE)} minutes`);
    assert.equal(rig.ledger.session('a')?.endReason, 'budget');
    assert.ok(rig.bill().charged > 30 * CENT);
    assert.ok(rig.bill().charged <= 40 * CENT);
  });

  it('lets a session keep its lease, and get no other, when the limit is lowered under it', async () => {
    const rig = new Rig({ credit: 100 * USD });
    await rig.start('a');
    await rig.clock.advance(10 * MINUTE);
    rig.ledger.setLimit(ACCOUNT, 'account', '', CENT);
    await rig.clock.advance(20 * MINUTE);
    assert.equal(rig.ledger.session('a')?.state, 'closed');
    assert.ok(rig.provider.ranMs('a') <= 16 * MINUTE);
  });

  it('refuses a session over the number that may run, until one ends', async () => {
    const rig = new Rig({ credit: USD, maxConcurrent: 1 });
    await rig.start('a', { maxDurationMs: 10 * MINUTE });
    assert.deepEqual(await rig.start('b'), {
      granted: false,
      reason: 'concurrency',
      leaseMs: 0,
    });
    await rig.clock.advance(11 * MINUTE);
    assert.equal((await rig.start('b')).granted, true);
  });

  it('sets aside the price of keeping the saved state, and charges it only if there is one', async () => {
    const run = async (checkpointTakesMs: number): Promise<number> => {
      const rig = new Rig({ credit: 20 * CENT });
      rig.checkpointTakesMs = checkpointTakesMs;
      await rig.start('a', { retention: 5 * CENT });
      await rig.clock.advance(HOUR);
      const { charged, held } = rig.bill();
      assert.equal(held, 0);
      assert.ok(charged <= 20 * CENT);
      return charged - Math.floor((rig.provider.ranMs('a') * RATE) / HOUR);
    };
    assert.equal(await run(2 * SECOND), 5 * CENT);
    // The save hangs: the machine is stopped all the same, and nothing is kept or charged for.
    assert.equal(await run(HOUR), 0);
  });
});

describe('before a session starts', () => {
  it('creates nothing when there is no balance', async () => {
    const rig = new Rig({ credit: 0 });
    assert.deepEqual(await rig.start('a'), {
      granted: false,
      reason: 'budget',
      limitedBy: 'prepaid balance',
      leaseMs: 0,
    });
    await rig.clock.advance(HOUR);
    assert.deepEqual(rig.bill(), { charged: 0, held: 0, provider: 0 });
    assert.deepEqual(rig.ledger.unsettled(), []);
  });

  it('estimates how long the budget lasts, and the session then lasts that long', async () => {
    const rig = new Rig({ credit: 60 * CENT });
    const estimate = rig.ledger.estimate(rig.request('a'), START);
    assert.deepEqual(estimate, {
      ratePerHour: RATE,
      upFront: FIRST_LEASE,
      runnableMs: 59 * MINUTE,
      limitedBy: 'prepaid balance',
    });
    await rig.start('a');
    await rig.clock.advance(2 * HOUR);
    const early = estimate.runnableMs - rig.provider.ranMs('a');
    assert.ok(early >= 0 && early <= 30 * SECOND, `it ended ${String(early)} ms early`);
  });
});

describe('an estimate at the last of the budget', () => {
  it('quotes what starting would reserve, or nothing when it would be refused', () => {
    for (const [credit, upFront, runnableMs] of [
      [4 * CENT, 4 * CENT, 3 * MINUTE],
      [3 * CENT, 0, 0],
    ] as const) {
      const rig = new Rig({ credit });
      const { ledger } = rig;
      const request = rig.request('a');
      const estimate = ledger.estimate(request, START);
      assert.deepEqual([estimate.upFront, estimate.runnableMs], [upFront, runnableMs]);
      assert.equal(ledger.open(request, START).granted, upFront > 0);
      assert.equal(ledger.session('a')?.reserved ?? 0, upFront);
    }
  });
});

describe('the cap that is named', () => {
  it('is the one met first, when a longer session would meet another as well', () => {
    const { ledger, request } = capped(3 * CENT);
    const refused = ledger.open(request, START);
    assert.equal(refused.limitedBy, 'session maximum');
    assert.equal(ledger.estimate(request, START).limitedBy, 'session maximum');
    const longer = capped(10 * CENT);
    assert.equal(longer.ledger.estimate(longer.request, START).limitedBy, 'session maximum');
  });
});

/** A session with a maximum of its own, on a balance of twenty cents. */
function capped(maxSpend: number) {
  const rig = new Rig({ credit: 20 * CENT });
  return { ledger: rig.ledger, request: rig.request('a', { maxSpend }) };
}

describe('automatic top-up', () => {
  it('is off until the owner turns it on', () => {
    const rig = new Rig({ credit: CENT });
    assert.equal(rig.ledger.topUpDue(ACCOUNT, START), undefined);
  });

  it('is one payment however often it is asked for or confirmed, up to its monthly maximum', () => {
    const { ledger } = new Rig({ credit: CENT });
    ledger.enableTopUp(ACCOUNT, 10 * USD, 5 * USD, 5 * USD);
    const due = ledger.topUpDue(ACCOUNT, START);
    assert.deepEqual(ledger.topUpDue(ACCOUNT, START), due);
    assert.ok(due);
    ledger.finishTopUp(due.id, 'paid');
    ledger.finishTopUp(due.id, 'paid');
    assert.equal(ledger.balance(ACCOUNT), 5 * USD + CENT);
    assert.equal(ledger.topUpDue(ACCOUNT, START), undefined);
    assert.ok(ledger.topUpDue(ACCOUNT, Date.UTC(2027, 1, 1)));
  });

  it('turns itself off when a payment is declined', () => {
    const { ledger } = new Rig({ credit: CENT });
    ledger.enableTopUp(ACCOUNT, 10 * USD, 5 * USD, 50 * USD);
    ledger.finishTopUp(ledger.topUpDue(ACCOUNT, START)?.id ?? '', 'failed');
    assert.equal(ledger.balance(ACCOUNT), CENT);
    assert.equal(ledger.topUpDue(ACCOUNT, START), undefined);
  });
});
