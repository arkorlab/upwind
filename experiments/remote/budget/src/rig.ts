import { type Clock, VirtualClock } from './clock.ts';
import {
  type Decision,
  DEFAULT_POLICY,
  Ledger,
  type Policy,
  type SessionRequest,
} from './ledger.ts';
import { type Faults, MockProvider } from './mock-provider.ts';
import { HOUR, MINUTE, SECOND, USD } from './money.ts';
import { Supervisor } from './supervisor.ts';
import { type Notice, runWorker } from './worker.ts';

/** USD 0.60 an hour: a round number, a cent a minute. It is no provider's price. */
export const RATE = 0.6 * USD;
export const ACCOUNT = 'acme';
export const START = Date.UTC(2027, 0, 10);
const SWEEP_EVERY = 10 * SECOND;

export interface RigOptions {
  credit: number;
  policy?: Partial<Policy>;
  faults?: Partial<Faults>;
  maxConcurrent?: number;
  start?: number;
  file?: string;
}

/** The whole system on a virtual clock, with a provider that breaks on demand. */
export class Rig {
  readonly clock: VirtualClock;
  readonly ledger: Ledger;
  readonly provider: MockProvider;
  readonly supervisor: Supervisor;
  readonly notices: Notice[] = [];
  /** Whether workers reach the controller. */
  online = true;
  /** Whether anything sweeps. */
  supervised = true;
  /** Whether machines start a worker, and whether the ones that run are alive. */
  workers = true;
  readonly #granted = new Map<string, number>();
  renewals = 0;
  idleMs = 0;
  workerClock: Clock;
  checkpointTakesMs = 2 * SECOND;
  /** What a worker's question goes through; a test may put a delay or a repeat here. */
  transport = (ask: () => Decision): Promise<Decision> => Promise.resolve(ask());

  constructor(options: RigOptions) {
    this.clock = new VirtualClock(options.start ?? START);
    this.workerClock = this.clock;
    this.ledger = new Ledger(options.file ?? ':memory:', { ...DEFAULT_POLICY, ...options.policy });
    this.ledger.createAccount(ACCOUNT, options.maxConcurrent ?? 100);
    if (options.credit > 0) {
      this.ledger.addCredit('first payment', ACCOUNT, options.credit);
    }
    this.provider = new MockProvider(this.clock, options.faults);
    this.provider.onStart = (name) => {
      if (this.workers) {
        void this.#work(name);
      }
    };
    this.supervisor = new Supervisor(this.ledger, this.provider, () => this.clock.now());
    const sweep = (): void => {
      if (this.supervised) {
        void this.supervisor.sweep();
      }
      this.clock.after(SWEEP_EVERY, sweep);
    };
    this.clock.after(SWEEP_EVERY, sweep);
  }

  request(id: string, more: Partial<SessionRequest> = {}): SessionRequest {
    return {
      id,
      account: ACCOUNT,
      project: 'web',
      agent: id,
      ratePerHour: RATE,
      retention: 0,
      maxDurationMs: 8 * HOUR,
      idleTimeoutMs: 30 * MINUTE,
      ...more,
    };
  }

  /** What `dev --remote` would do: reserve, and only then create a machine. */
  async start(id: string, more: Partial<SessionRequest> = {}): Promise<Decision> {
    const decision = this.ledger.open(this.request(id, more), this.clock.now());
    if (decision.granted) {
      this.#granted.set(id, decision.leaseMs);
      await this.supervisor.launch(id).catch(() => {});
    }
    return decision;
  }

  /** What the customer was charged, and what the provider billed for the same machines. */
  bill(ratePerHour = RATE): { charged: number; held: number; provider: number } {
    const { captured, held } = this.ledger.totals(ACCOUNT);
    return { charged: captured, held, provider: this.provider.billed(ratePerHour) };
  }

  async #work(name: string): Promise<void> {
    const { policy } = this.ledger;
    // A hung machine's worker ends in an error, and the machine goes on.
    await runWorker({
      clock: this.workerClock,
      firstLeaseMs: Math.min(policy.minLeaseMs, this.#granted.get(name) ?? 0),
      drainMs: 30 * SECOND,
      renewEveryMs: Math.min(MINUTE, policy.leaseMs / 4),
      requestTimeoutMs: 5 * SECOND,
      idleMs: () => this.idleMs,
      renew: async () => {
        this.renewals += 1;
        if (!this.workers) {
          // The worker is dead: it never hears anything again.
          return new Promise<never>(() => {});
        }
        if (!this.online) {
          throw new Error('the network is down');
        }
        return this.transport(() => this.ledger.renew(name, this.idleMs, this.clock.now()));
      },
      checkpoint: async () => {
        await this.clock.sleep(this.checkpointTakesMs);
        if (!this.workers) {
          throw new Error('the worker is dead');
        }
        this.provider.saveCheckpoint(name, `checkpoint of ${name}`);
        return `checkpoint of ${name}`;
      },
      powerOff: async () => {
        if (this.workers) {
          await this.provider.powerOff(name);
        }
      },
      notify: (notice) => {
        if (this.workers) {
          this.notices.push(notice);
        }
      },
    }).catch(() => {});
  }
}
