import { Ledger } from '../src/ledger.ts';
import { ACCOUNT, RATE, START } from '../src/rig.ts';

/**
 * One agent, as a process of its own: opens the ledger's file, waits for the moment every agent
 * waits for, and asks to start a session. `die` ends the process there, as a kill would.
 */
const [file = '', agent = '', at = '0', then = ''] = process.argv.slice(2);
const ledger = new Ledger(file);
while (Date.now() < Number(at)) {
  // Spinning, since a timer would wake each process at a different time.
}
const decision = ledger.open(
  {
    id: agent,
    account: ACCOUNT,
    project: 'web',
    agent,
    ratePerHour: RATE,
    retention: 0,
    maxDurationMs: 3_600_000,
    idleTimeoutMs: 3_600_000,
  },
  START,
);
process.stdout.write(decision.granted ? 'granted' : decision.reason);
if (then === 'die') {
  process.kill(process.pid, 'SIGKILL');
}
