import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  assumptions,
  competitorCosts,
  grossMargin,
  hoursForBudget,
  laptopBreakEvenHours,
  machineFor,
  monthlyCost,
  POLICIES,
  prices,
  runHours,
  runningHour,
} from './cost-model.mts';

const byId = (id: string) => {
  const found = assumptions.personas.find((one) => one.id === id);
  assert.ok(found);
  return found;
};

test('a machine has room for every worktree', () => {
  for (const persona of assumptions.personas) {
    for (const family of ['e2', 'c4d']) {
      const machine = machineFor(persona, family);
      assert.ok(machine.gib >= persona.worktrees * persona.gibPerWorktree + assumptions.osGib);
    }
  }
});

test('a need no machine meets is an error, not a smaller machine', () => {
  assert.throws(() => machineFor({ ...byId('A'), gibPerWorktree: 500 }, 'e2'), /no e2 machine/);
});

test('the parts add up to the total', () => {
  for (const persona of assumptions.personas) {
    for (const policy of POLICIES) {
      const cost = monthlyCost(persona, policy);
      const { compute, spare, disk, suspended, network, orchestration } = cost;
      const sum = compute + spare + disk + suspended + network + orchestration;
      assert.ok(Math.abs(sum - cost.total) < 1e-9);
    }
  }
});

test('one hour a day by hand', () => {
  const a = byId('A');
  // 21 days × (1 h + 1.375 stops × (0.25 + 0.025) h)
  assert.ok(Math.abs(runHours(a, 'auto-suspend') - 28.940625) < 1e-9);
  const cost = monthlyCost(a, 'auto-suspend');
  assert.equal(cost.machine, 'e2-standard-4');
  assert.ok(Math.abs(cost.compute - 28.940625 * (0.17193144 + 0.005)) < 1e-9);
  assert.ok(Math.abs(cost.disk - 6.5) < 1e-9);
});

test('no policy runs for more hours than the month has', () => {
  for (const persona of assumptions.personas) {
    for (const policy of POLICIES) {
      assert.ok(runHours(persona, policy) <= assumptions.hoursPerMonth);
    }
  }
});

test('a budget spent on the hours it buys leaves the margin it was given', () => {
  const machine = machineFor(byId('B'), 'e2');
  const hours = hoursForBudget(50, machine, 0.3);
  const disk = assumptions.diskGib * prices.gcp.balancedDiskGibMonth;
  const suspended = (730 - hours) * (16 / 1.15) * prices.gcp.suspendedMemoryGibHour;
  const cost = hours * runningHour(machine) + disk + suspended;
  assert.ok(Math.abs(grossMargin(50, cost) - 0.3) < 1e-9);
});

test('a budget below the price of the disk buys nothing', () => {
  assert.equal(hoursForBudget(5, machineFor(byId('A'), 'e2'), 0), 0);
});

test('an offer with the memory but not the cores has no price', () => {
  const costs = competitorCosts({ ...byId('D'), gibPerWorktree: 1 });
  assert.equal(costs['cloudflareContainers'], null);
  assert.equal(costs['vercelSandboxTokyo'], null);
});

test('CPU billed while active is not billed while idle', () => {
  const b = byId('B');
  // 168 h connected, half of it busy, on 2 vCPU at 30%: 50.4 vCPU-hours.
  const memory = runHours(b, 'auto-suspend') * 11.5 * 0.009;
  const cost = competitorCosts(b)['cloudflareContainers'];
  assert.ok(typeof cost === 'number' && Math.abs(cost - (memory + 50.4 * 0.072)) < 1e-9);
});

test('a laptop costs the same as its break-even hours, standing cost included', () => {
  const machine = machineFor(byId('F64'), 'e2');
  const laptop = { price: 3600, gib: 48 };
  const hours = laptopBreakEvenHours(laptop, machine, 1);
  const suspended = (730 - hours) * 48 * prices.gcp.suspendedMemoryGibHour;
  assert.ok(Math.abs(hours * runningHour(machine) + 6.5 + suspended - 100) < 1e-9);
});

test('an offer that is too small has no price', () => {
  assert.equal(competitorCosts(byId('F64'))['cloudflareContainers'], null);
  assert.equal(competitorCosts(byId('F64'))['dockerCloud'], null);
});
