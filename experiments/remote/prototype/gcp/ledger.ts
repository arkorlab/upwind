import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** What the owner of the experiment allowed, in USD at list prices, before credits. */
export const BUDGET = 20;
/** Never planned with: taxes, a price that has changed, or a cost nobody thought of. */
export const MARGIN = 3;

export interface Entry {
  name: string;
  project: string;
  machine: string;
  zone: string;
  createdAt: string;
  /** What it can cost at most. It counts in full until the machine is known to be gone. */
  reserved: number;
  /** What it did cost by the clock, once deleted. */
  settled?: number;
}

const directory = process.env.UPWIND_REMOTE_STATE ?? join(homedir(), '.upwind-remote');
const path = join(directory, 'gcp-ledger.json');

export function read(): Entry[] {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function change(update: (entries: Entry[]) => void) {
  mkdirSync(directory, { recursive: true });
  const lock = `${path}.lock`;
  let handle: number;
  try {
    handle = openSync(lock, 'wx');
  } catch {
    throw new Error(`another run holds the ledger; if there is none, delete ${lock}`);
  }
  try {
    const entries = read();
    update(entries);
    writeFileSync(`${path}.tmp`, `${JSON.stringify(entries, null, 2)}\n`);
    renameSync(`${path}.tmp`, path);
  } finally {
    closeSync(handle);
    rmSync(lock);
  }
}

export const spent = () =>
  read().reduce((sum, { reserved, settled }) => sum + (settled ?? reserved), 0);

/** Sets the money aside before the machine exists, or refuses. */
export function reserve(entry: Entry) {
  change((entries) => {
    const already = entries.reduce((sum, { reserved, settled }) => sum + (settled ?? reserved), 0);
    if (already + entry.reserved > BUDGET - MARGIN) {
      throw new Error(
        `refused: $${already.toFixed(2)} is spent or reserved, and this can cost $${entry.reserved.toFixed(2)}; ` +
          `the limit is $${BUDGET} less a margin of $${MARGIN}`,
      );
    }
    entries.push(entry);
  });
}

export function settle(name: string, amount: number) {
  change((entries) => {
    const entry = entries.find((candidate) => candidate.name === name);
    if (entry) entry.settled = Math.min(entry.reserved, amount);
  });
}
