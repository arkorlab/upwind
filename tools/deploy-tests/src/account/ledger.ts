import { mintAppName } from './names.ts';

/**
 * What each application of this job has on the account: written down before it is asked for, so that
 * a request whose answer was lost is cleaned up like one that was answered.
 */

export interface Made {
  readonly name: string;
  readonly scripts: Set<string>;
  /** KV namespaces, by id, with the title each was asked for by. */
  readonly kv: Map<string, string>;
  readonly buckets: Set<string>;
  /** The id of the route that gives it its hostname, where it has one. */
  route?: string | undefined;
  /**
   * What was asked for and is deleted by an id only its answer says: the titles of namespaces, and
   * the pattern of a route. Each is here until that answer is, and looked for by name where none came.
   */
  readonly asked: { readonly kv: Set<string>; route?: string | undefined };
  /** Whether it is being deleted: from then on nothing more is made for it. */
  ending: boolean;
}

/** Something asked for too late, by a command that was cut off: refused, and nothing wrong with the run. */
export class EndedError extends Error {
  constructor(message = 'the application is being deleted', options?: ErrorOptions) {
    super(message, options);
    this.name = 'EndedError';
  }
}

/** More applications than any shard has: past this, something is asking for names in a loop. */
const MAX_APPS = 2000;

export class Ledger {
  readonly #apps = new Map<string, Made>();
  #minted = 0;
  readonly runId: string;

  constructor(runId: string) {
    this.runId = runId;
  }

  /** A name nothing on the account has, for one application. */
  claim(now: number = Date.now()): Made {
    if (this.#minted >= MAX_APPS) {
      throw new Error('this job has named as many applications as it may');
    }
    this.#minted += 1;
    let name = mintAppName(this.runId, now);
    while (this.#apps.has(name)) {
      name = mintAppName(this.runId, now);
    }
    const made: Made = {
      name,
      scripts: new Set(),
      kv: new Map(),
      buckets: new Set(),
      asked: { kv: new Set() },
      ending: false,
    };
    this.#apps.set(name, made);
    return made;
  }

  /** The application of a name this job gave out and has not let go of. */
  of(name: string | undefined): Made | undefined {
    return name === undefined ? undefined : this.#apps.get(name);
  }

  all(): Made[] {
    return [...this.#apps.values()];
  }

  /** Forget an application nothing is left of. */
  forget(name: string): void {
    this.#apps.delete(name);
  }
}
