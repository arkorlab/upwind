import type { Interval } from './money.ts';

/** What the supervisor needs of a provider of machines. Every call must fail or answer in time. */
export interface Provider {
  /**
   * Creates the machine of a session, named by it. `deadline` is given to the provider itself to
   * stop the machine at, whatever has become of everything here. On Compute Engine it has to be
   * `terminationTime`: `maxRunDuration` starts again when a stopped VM is started.
   */
  create(name: string, deadline: number): Promise<void>;
  describe(name: string): Promise<Machine | undefined>;
  stop(name: string): Promise<void>;
  /** The names of the machines that are running for this product, known to the ledger or not. */
  listRunning(): Promise<string[]>;
  /** What has been metered so far. It may be late, repeated and in any order. */
  usage(name: string): Promise<(Interval & { final: boolean })[]>;
}

export interface Machine {
  state: 'running' | 'stopped';
  /** The state it saved before it stopped, if it did. */
  checkpoint: string | null;
}
