/** One agent: its worktree, its server, its page, and the edits it makes. */
import type { ChildProcess } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

import { turnOf } from './agent-script.ts';
import type { AgentPage } from './browser.ts';
import { now } from './browser.ts';
import { applySteps, type SaveMode } from './edits.ts';
import {
  type EditTemplate,
  type Effect,
  type Expectation,
  fillIn,
  foreignAgents,
  type Revision,
  type Route,
  type Workload,
} from './workload.ts';
import type { Worktree } from './worktrees.ts';

export interface EditRecord {
  readonly agent: number;
  readonly kind: string;
  readonly effect: Effect | 'burst';
  readonly revision: number;
  /** When the save that shows began. Saves before that were the edit's too (`savingMs`). */
  readonly savedAt: number;
  readonly savingMs: number;
  /** From there to the frame that showed it having been drawn. Null: it was not seen. */
  readonly latencyMs: number | null;
  /** From there to this process having heard so. */
  readonly observedMs: number | null;
  readonly ok: boolean;
  readonly failure: string | null;
  readonly fullReload: boolean;
  /** Whether the page reloaded between the edit before this one having shown and this one. */
  readonly reloadedBefore: boolean;
  /** Whether the client state was what it was before. Null where it is not looked at. */
  readonly stateKept: boolean | null;
  /** What was shown between, but for what was there before. */
  readonly between: readonly string[];
  readonly leaked: readonly number[];
  readonly bytesSaved: number;
}

export interface AgentOptions {
  readonly saveMode: SaveMode;
  readonly timeoutMs: number;
  readonly seed: number;
}

/** What `config` waits for: a server that starts again, and compiles the page again. */
const RESTART_TIMES = 4;

export class Agent {
  readonly id: number;
  readonly worktree: Worktree;
  readonly route: Route;
  readonly origin: string;
  readonly port: number;
  readonly #workload: Workload;
  readonly #options: AgentOptions;
  server: ChildProcess | null = null;
  view: AgentPage | null = null;
  #revision = 0;
  /** How many documents the page had loaded when its state was last counted up. */
  #documents = 0;

  constructor(
    worktree: Worktree,
    route: Route,
    port: number,
    workload: Workload,
    options: AgentOptions,
  ) {
    this.id = worktree.id;
    this.worktree = worktree;
    this.route = route;
    this.port = port;
    this.origin = `http://localhost:${port}`;
    this.#workload = workload;
    this.#options = options;
  }

  #page(): AgentPage {
    if (this.view === null) throw new Error(`agent ${this.id} has no page open`);
    return this.view;
  }

  /** Opens the agent's route, and returns how long until it answered to a click. */
  async open(view: AgentPage, timeoutMs: number, url = this.route.url): Promise<number> {
    this.view = view;
    const started = performance.now();
    await view.goto(this.origin + url, timeoutMs);
    await this.#countUp(timeoutMs);
    return Math.round(performance.now() - started);
  }

  async #countUp(timeoutMs: number): Promise<void> {
    const { state } = this.#workload;
    if (state !== undefined) await this.#page().click(state.change, state.value, timeoutMs);
    this.#documents = this.#page().documents;
  }

  /** What the page says of whose server rendered it. */
  async identity(): Promise<string | null> {
    const { identity } = this.#workload;
    return identity === undefined ? null : this.#page().page.locator(identity).textContent();
  }

  template(kind: string): EditTemplate {
    const template = this.#workload.edits.find((each) => each.kind === kind);
    if (template === undefined) throw new Error(`the workload has no edit called ${kind}`);
    return template;
  }

  async edit(kind: string): Promise<EditRecord> {
    const template = this.template(kind);
    return this.#make(kind, template.effect, template.expect, (revision) => {
      const steps = fillIn(template.steps, this.route, revision);
      return Promise.resolve(this.#save(steps));
    });
  }

  /** Saves the same edit several times in a row, and waits for the last of them. */
  async rapid(kind: string, saves: number, everyMs: number): Promise<EditRecord> {
    const template = this.template(kind);
    this.#revision += saves - 1;
    return this.#make('rapid', template.effect, template.expect, async (last) => {
      let saved = { savedAt: 0, bytes: 0 };
      for (let left = saves - 1; left >= 0; left -= 1) {
        const revision = { ...last, revision: last.revision - left };
        saved = this.#save(fillIn(template.steps, this.route, revision));
        if (left > 0) await sleep(everyMs);
      }
      return saved;
    });
  }

  /** One turn of a scripted agent. It fails if any of what it changed is not on the page after. */
  async burst(): Promise<EditRecord> {
    const next: Revision = { agent: this.id, revision: this.#revision + 1 };
    const turn = turnOf(this.#options.seed, this.route, next);
    const [first] = turn.shows;
    if (first === undefined) throw new Error('a turn shows nothing');
    const record = await this.#make(
      turn.breaks ? 'burst-broken-between' : 'burst',
      'burst',
      { type: 'text', selector: first[0], text: first[1] },
      async () => {
        let bytes = 0;
        let savedAt = 0;
        for (const [at, { afterMs, step }] of turn.saves.entries()) {
          await sleep(afterMs);
          const saved = this.#save([step]);
          if (at === turn.settles) savedAt = saved.savedAt;
          bytes += saved.bytes;
        }
        return { savedAt, bytes };
      },
    );
    if (!record.ok) return record;
    for (const [selector, text] of turn.shows) {
      const deadline = now() + this.#options.timeoutMs;
      while ((await this.#page().read({ type: 'text', selector, text })) !== text) {
        if (now() > deadline) return { ...record, ok: false, failure: `${selector} did not follow` };
        await sleep(50);
      }
    }
    return record;
  }

  #save(steps: EditTemplate['steps']): { savedAt: number; bytes: number } {
    const savedAt = now();
    const { bytes } = applySteps(this.worktree.directory, steps, this.#options.saveMode);
    return { savedAt, bytes };
  }

  async #make(
    kind: string,
    effect: EditRecord['effect'],
    template: Expectation,
    save: (revision: Revision) => Promise<{ savedAt: number; bytes: number }>,
  ): Promise<EditRecord> {
    this.#revision += 1;
    const revision: Revision = { agent: this.id, revision: this.#revision };
    const expect = fillIn(template, this.route, revision);
    const timeoutMs = this.#options.timeoutMs * (effect === 'restart' ? RESTART_TIMES : 1);
    const view = this.#page();
    const { state } = this.#workload;
    const readState = (): Promise<string> | null =>
      state === undefined ? null : view.read({ type: 'text', selector: state.value, text: '' });

    // A page that was loaded again starts from nothing, and an edit is to find a state to keep.
    const reloadedBefore = view.documents > this.#documents;
    if (reloadedBefore) await this.#countUp(this.#options.timeoutMs);
    const stateBefore = await readState();
    const before = expect.type === 'fetch' ? null : await view.read(expect);
    const documents = view.documents;
    const seen = expect.type === 'fetch' ? null : await view.expect(expect);
    const began = now();
    const { savedAt, bytes } = await save(revision);

    let latencyMs: number | null = null;
    let failure: string | null = null;
    let between: string[] = [];
    let stateAfter: string | null = null;
    if (expect.type === 'fetch') {
      const answer = await this.#answers(expect, timeoutMs);
      if (answer === null) failure = `no such answer within ${timeoutMs} ms`;
      else latencyMs = answer - savedAt;
      stateAfter = await readState();
    } else {
      const sighting = await seen?.(timeoutMs);
      if (sighting === null || sighting === undefined) {
        const shown = await view.read(expect).catch(() => '(no page)');
        failure = `showed ${JSON.stringify(shown.slice(0, 80))} after ${timeoutMs} ms`;
      } else {
        latencyMs = sighting.drawnAt - savedAt;
        stateAfter = sighting.state;
        // The last is what was waited for.
        between = sighting.shown.slice(0, -1).filter((value) => value !== before);
      }
    }
    const observedMs = failure === null ? now() - savedAt : null;
    const fullReload = view.documents > documents;
    if (fullReload && failure === null) await this.#countUp(this.#options.timeoutMs);
    return {
      agent: this.id,
      kind,
      effect,
      revision: revision.revision,
      savedAt,
      savingMs: +(savedAt - began).toFixed(1),
      latencyMs: latencyMs === null ? null : +latencyMs.toFixed(1),
      observedMs: observedMs === null ? null : +observedMs.toFixed(1),
      ok: failure === null,
      failure,
      fullReload,
      reloadedBefore,
      stateKept: stateBefore === null || failure !== null ? null : stateAfter === stateBefore,
      between,
      leaked: foreignAgents(between.join(' '), this.id),
      bytesSaved: bytes,
    };
  }

  /** Asks the server until it gives the answer, and returns when it had. */
  async #answers(
    expect: Extract<Expectation, { type: 'fetch' }>,
    timeoutMs: number,
  ): Promise<number | null> {
    const deadline = now() + timeoutMs;
    while (now() < deadline) {
      try {
        const response = await fetch(this.origin + expect.path, {
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await response.text();
        if (response.status === expect.status && text.includes(expect.text ?? '')) return now();
      } catch {
        // Restarting, or not there yet.
      }
      await sleep(10);
    }
    return null;
  }
}
