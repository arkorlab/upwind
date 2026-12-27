import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.UPWIND_REMOTE_STATE = mkdtempSync(join(tmpdir(), 'ur-ledger-'));
const { BUDGET, MARGIN, reserve, settle, spent } = await import('../gcp/ledger.ts');
const { cost } = await import('../gcp/prices.ts');

const entry = (name: string, reserved: number) => ({
  name,
  reserved,
  project: 'p',
  machine: 'e2-standard-4',
  zone: 'z',
  createdAt: new Date().toISOString(),
});

test('a machine is refused when it could pass the budget, and what was not used comes back', () => {
  reserve(entry('a', 10));
  assert.throws(() => reserve(entry('b', BUDGET - MARGIN - 9)), /refused/);
  assert.equal(spent(), 10);
  settle('a', 1.5);
  reserve(entry('b', BUDGET - MARGIN - 9));
  assert.equal(spent(), 1.5 + BUDGET - MARGIN - 9);
  settle('a', 100);
  assert.ok(spent() <= BUDGET, 'a settlement is never more than was reserved');
});

test('a machine without a known price has no cost, and so cannot be reserved', () => {
  assert.throws(() => cost('m3-ultramem-128', 1, 0), /no price/);
});
