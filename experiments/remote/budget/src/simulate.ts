import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { VirtualClock } from './clock.ts';
import { MockProvider } from './mock-provider.ts';
import { costFloor, HOUR, MINUTE, SECOND, USD } from './money.ts';
import { RATE, Rig, START } from './rig.ts';

/**
 * What the length of a lease costs and buys, and what the model is worth beside one that reads the
 * meter and stops at the limit. Everything here is simulated: a virtual clock, a mock provider, and
 * a price of USD 0.60 an hour chosen for its arithmetic. No figure is a measurement of any cloud.
 */

const LEASES = [1, 2, 5, 10, 15].map((minutes) => minutes * MINUTE);
const GRACE = MINUTE;
const MAX_DURATION = 8 * HOUR;

function rigWith(leaseMs: number, credit: number): Rig {
  const minLeaseMs = Math.min(leaseMs, 2.5 * MINUTE);
  return new Rig({ credit, policy: { leaseMs, graceMs: GRACE, minLeaseMs } });
}

const dollars = (amount: number): number => Number((amount / USD).toFixed(4));

/** Sessions run until USD 1 is gone, and nothing fails. */
async function exhaustion(leaseMs: number, sessions: number) {
  const rig = rigWith(leaseMs, USD);
  for (let n = 0; n < sessions; n += 1) {
    await rig.start(`s${String(n)}`);
  }
  await rig.clock.advance(3 * HOUR);
  const { charged, provider } = rig.bill();
  return { sessions, charged: dollars(charged), provider: dollars(provider) };
}

/** Whether a session outlives an outage that begins at the worst moment, just before a renewal. */
async function survives(leaseMs: number, outageMs: number): Promise<boolean> {
  const rig = rigWith(leaseMs, 100 * USD);
  await rig.start('s');
  await rig.clock.advance(10 * Math.min(MINUTE, leaseMs / 4) - SECOND);
  rig.online = false;
  await rig.clock.advance(outageMs);
  rig.online = true;
  await rig.clock.advance(10 * SECOND);
  return (
    rig.ledger.session('s')?.state === 'open' && !rig.notices.some((n) => n.kind === 'stopping')
  );
}

async function longestOutage(leaseMs: number): Promise<number> {
  let lasts = 0;
  let ends = leaseMs;
  while (ends - lasts > SECOND) {
    const middle = Math.round((lasts + ends) / 2);
    if (await survives(leaseMs, middle)) {
      lasts = middle;
    } else {
      ends = middle;
    }
  }
  return Math.floor(lasts / SECOND);
}

/** A worker that dies ten minutes in, and then what stops its machine: a sweep, or only the provider. */
async function crash(leaseMs: number, supervised: boolean) {
  const rig = rigWith(leaseMs, 100 * USD);
  await rig.start('s', { maxDurationMs: MAX_DURATION });
  await rig.clock.advance(10 * MINUTE);
  rig.workers = false;
  rig.supervised = supervised;
  await rig.clock.advance(MAX_DURATION);
  rig.supervised = true;
  await rig.clock.advance(MINUTE);
  const { charged, provider } = rig.bill();
  return {
    ranMinutes: Number((rig.provider.ranMs('s') / MINUTE).toFixed(1)),
    charged: dollars(charged),
    provider: dollars(provider),
    absorbedByOperator: dollars(provider - charged),
  };
}

/** The usual alternative: read the meter every minute, and stop everything once it shows USD 1. */
async function meterAndStop(sessions: number, meteringDelayMs: number) {
  const clock = new VirtualClock(START);
  const provider = new MockProvider(clock, { meteringDelayMs });
  const names = Array.from({ length: sessions }, (_, n) => `s${String(n)}`);
  for (const name of names) {
    await provider.create(name, START + MAX_DURATION);
  }
  for (let spent = 0; spent < USD;) {
    await clock.advance(MINUTE);
    const usage = await Promise.all(names.map((name) => provider.usage(name)));
    spent = usage.flat().reduce((sum, { start, end }) => sum + costFloor(RATE, end - start), 0);
  }
  await Promise.all(names.map((name) => provider.stop(name)));
  return {
    sessions,
    meteringDelayMinutes: meteringDelayMs / MINUTE,
    cost: dollars(provider.billed(RATE)),
  };
}

const leases = await Promise.all(
  LEASES.map(async (leaseMs) => {
    const hour = rigWith(leaseMs, 100 * USD);
    await hour.start('s');
    await hour.clock.advance(HOUR);
    return {
      leaseMinutes: leaseMs / MINUTE,
      reservedPerSession: dollars((RATE * (leaseMs + GRACE)) / HOUR),
      renewalsPerHour: hour.renewals,
      longestOutageSeconds: await longestOutage(leaseMs),
      capOfOneDollar: [await exhaustion(leaseMs, 1), await exhaustion(leaseMs, 5)],
      crashWithSupervisor: await crash(leaseMs, true),
      crashWithoutSupervisor: await crash(leaseMs, false),
    };
  }),
);
const alternative = await Promise.all(
  [1, 5].flatMap((n) => [0, 10, 60].map((delay) => meterAndStop(n, delay * MINUTE))),
);

const results = {
  kind: 'simulation',
  note: 'A virtual clock and a mock provider. The price is chosen for its arithmetic. Not a measurement.',
  ratePerHour: dollars(RATE),
  graceMinutes: GRACE / MINUTE,
  maxDurationHours: MAX_DURATION / HOUR,
  reservation: leases,
  meterAndStop: alternative,
};
const file = path.join(import.meta.dirname, '../results/simulation.json');
writeFileSync(file, `${JSON.stringify(results, undefined, 2)}\n`);
console.log(JSON.stringify(results, undefined, 1));
