import type { Ledger } from './ledger.ts';
import type { Provider } from './provider.ts';

/**
 * Makes the provider's machines agree with the ledger. It keeps nothing in memory: `sweep` starts
 * from the ledger and from the provider each time, so it can crash anywhere, and any number of them
 * can run.
 */
export class Supervisor {
  readonly #ledger: Ledger;
  readonly #provider: Provider;
  readonly #now: () => number;

  constructor(ledger: Ledger, provider: Provider, now: () => number) {
    this.#ledger = ledger;
    this.#provider = provider;
    this.#now = now;
  }

  /** Creates the machine of a session the ledger has opened. */
  async launch(id: string): Promise<void> {
    const session = this.#ledger.session(id);
    if (session?.state !== 'open') {
      throw new Error(`Session "${id}" is not open.`);
    }
    // A failed answer is not a machine that was not made. The sweep finds out which it was.
    await this.#provider.create(id, session.hardDeadline);
  }

  /** To be run every few seconds. What fails is answered, and tried again by the next one. */
  async sweep(): Promise<unknown[]> {
    const results = await Promise.allSettled([
      // Apart, so that a meter that cannot be read does not keep a machine running.
      ...this.#ledger
        .unsettled()
        .flatMap(({ id, state }) => [
          this.#meter(id),
          ...(state === 'settling' ? [] : [this.#enforce(id)]),
        ]),
      this.#stopUnknown(),
    ]);
    return results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
  }

  async #meter(id: string): Promise<void> {
    this.#ledger.recordUsage(id, await this.#provider.usage(id));
  }

  async #enforce(id: string): Promise<void> {
    const machine = await this.#provider.describe(id);
    if (machine?.state === 'stopped') {
      this.#ledger.confirmStopped(id, { ran: true, checkpoint: machine.checkpoint });
      return;
    }
    // Decided by the ledger as it is now, since the worker may have renewed while the provider was
    // answering. From here on, the worker is told no if it asks for more.
    if (!this.#ledger.stopIfExpired(id, this.#now())) {
      return;
    }
    if (machine === undefined) {
      this.#ledger.confirmStopped(id, { ran: false, checkpoint: null });
    } else {
      await this.#provider.stop(id);
    }
  }

  /**
   * Machines no live session accounts for, such as one whose creation the provider finished after
   * its session was given up. Nobody is charged for them, so they are the operator's to lose.
   */
  async #stopUnknown(): Promise<void> {
    const running = await this.#provider.listRunning();
    await Promise.all(
      running.map(async (name) => {
        const state = this.#ledger.session(name)?.state;
        if (state === undefined || state === 'closed') {
          await this.#provider.stop(name);
        }
      }),
    );
  }
}
