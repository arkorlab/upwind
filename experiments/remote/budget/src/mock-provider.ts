import type { VirtualClock } from './clock.ts';
import { costCeil, type Interval, MINUTE, SECOND } from './money.ts';
import type { Machine, Provider } from './provider.ts';

/** What goes wrong. Each may be changed while machines run. */
export interface Faults {
  /** How long the provider takes to act on a request to create a machine. */
  createDelayMs: number;
  /** `lost`: the machine is made, and the answer never arrives. */
  create: 'ok' | 'lost';
  /** `fails`: the provider refuses. `lost`: it stops the machine, and the answer never arrives. */
  stop: 'ok' | 'fails' | 'lost';
  /** The machine cannot turn itself off. */
  powerOffFails: boolean;
  /** The meter cannot be read. */
  meteringFails: boolean;
  /** How long usage takes to appear after it happens. */
  meteringDelayMs: number;
  /** Usage is told several times, last first. */
  meteringRepeats: boolean;
}

interface MockMachine {
  deadline: number;
  startedAt: number;
  stoppedAt?: number;
  checkpoint: string | null;
}

const NO_FAULTS: Faults = {
  createDelayMs: 0,
  create: 'ok',
  stop: 'ok',
  powerOffFails: false,
  meteringFails: false,
  meteringDelayMs: 0,
  meteringRepeats: false,
};

/** Machines that exist only as times on a virtual clock. It creates nothing anywhere. */
export class MockProvider implements Provider {
  readonly faults: Faults;
  /** Runs when a machine has started: where a test starts its worker, or does not. */
  onStart: (name: string) => void = () => {};
  readonly #clock: VirtualClock;
  readonly #machines = new Map<string, MockMachine>();

  constructor(clock: VirtualClock, faults: Partial<Faults> = {}) {
    this.#clock = clock;
    this.faults = { ...NO_FAULTS, ...faults };
  }

  async create(name: string, deadline: number): Promise<void> {
    const { create, createDelayMs } = this.faults;
    this.#clock.after(createDelayMs, () => {
      // The name is the session's, so a request sent again does not make a second machine.
      if (this.#machines.has(name)) {
        return;
      }
      this.#machines.set(name, { deadline, startedAt: this.#clock.now(), checkpoint: null });
      // Compute Engine documents up to 30 seconds past the deadline; this always takes all of them.
      this.#clock.after(deadline + 30 * SECOND - this.#clock.now(), () => {
        this.#end(name);
      });
      this.onStart(name);
    });
    if (create === 'lost') {
      throw new Error('create: the connection was lost');
    }
  }

  async describe(name: string): Promise<Machine | undefined> {
    const machine = this.#machines.get(name);
    return (
      machine && {
        state: machine.stoppedAt === undefined ? 'running' : 'stopped',
        checkpoint: machine.checkpoint,
      }
    );
  }

  async stop(name: string): Promise<void> {
    if (this.faults.stop === 'fails') {
      throw new Error('stop: the provider is unavailable');
    }
    this.#end(name);
    if (this.faults.stop === 'lost') {
      throw new Error('stop: the connection was lost');
    }
  }

  async listRunning(): Promise<string[]> {
    return [...this.#machines].flatMap(([name, { stoppedAt }]) =>
      stoppedAt === undefined ? [name] : [],
    );
  }

  /** A stretch for each minute, and one for the whole run once the machine has stopped. */
  async usage(name: string): Promise<(Interval & { final: boolean })[]> {
    if (this.faults.meteringFails) {
      throw new Error('usage: the meter is unavailable');
    }
    const machine = this.#machines.get(name);
    if (machine === undefined) {
      return [];
    }
    const { startedAt, stoppedAt } = machine;
    const seen = this.#clock.now() - this.faults.meteringDelayMs;
    const records: (Interval & { final: boolean })[] = [];
    for (let end = startedAt + MINUTE; end <= Math.min(seen, stoppedAt ?? seen); end += MINUTE) {
      records.push({ start: end - MINUTE, end, final: false });
    }
    if (stoppedAt !== undefined && stoppedAt <= seen) {
      records.push({ start: startedAt, end: stoppedAt, final: true });
    }
    return this.faults.meteringRepeats ? [...records, ...records].toReversed() : records;
  }

  // ---- What a machine does to itself -------------------------------------------------------------

  async powerOff(name: string): Promise<void> {
    if (this.faults.powerOffFails) {
      throw new Error('power off: the machine is hung');
    }
    this.#end(name);
  }

  saveCheckpoint(name: string, checkpoint: string): void {
    const machine = this.#machines.get(name);
    if (machine !== undefined && machine.stoppedAt === undefined) {
      machine.checkpoint = checkpoint;
    }
  }

  // ---- What it really cost -----------------------------------------------------------------------

  /** What the provider bills for its machines, with Compute Engine's minimum of one minute each. */
  billed(ratePerHour: number): number {
    return [...this.#machines.values()].reduce((total, { startedAt, stoppedAt }) => {
      const ran = (stoppedAt ?? this.#clock.now()) - startedAt;
      return total + costCeil(ratePerHour, Math.max(MINUTE, ran));
    }, 0);
  }

  ranMs(name: string): number {
    const machine = this.#machines.get(name);
    return machine === undefined ? 0 : (machine.stoppedAt ?? this.#clock.now()) - machine.startedAt;
  }

  #end(name: string): void {
    const machine = this.#machines.get(name);
    if (machine !== undefined) {
      machine.stoppedAt ??= this.#clock.now();
    }
  }
}
