/** One run: its agents, what is written down of it, and the end of everything it started. */
import type { ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { Agent, type EditRecord } from './agent.ts';
import { AgentPage, now, openBrowser, type RunningBrowser } from './browser.ts';
import type { SaveMode } from './edits.ts';
import { machineUsage, Sampler } from './resources.ts';
import { killsIn, start, stop, untilAnswering } from './servers.ts';
import type { Route, Workload } from './workload.ts';
import { addWorktree, diskUsage } from './worktrees.ts';

export interface SessionOptions {
  readonly app: string;
  readonly out: string;
  readonly worktrees: number;
  readonly edits: number;
  readonly kinds: readonly string[];
  readonly pauseMs: number;
  readonly timeoutMs: number;
  readonly basePort: number;
  readonly saveMode: SaveMode;
  readonly seed: number;
  readonly minutes: number;
  readonly routes: number;
  readonly background: readonly string[];
  readonly serverCommand: string | null;
  readonly group: string | null;
  readonly minAvailableMib: number;
  readonly sampleMs: number;
}

/**
 * The machine was about to run out of memory, or a server ended by itself: a limit that was found,
 * and what was measured until then is the result.
 */
export class LimitReached extends Error {
  readonly result: 'out-of-room' | 'server-died';

  constructor(result: 'out-of-room' | 'server-died', message: string) {
    super(message);
    this.result = result;
  }
}

/** A first page of a very large application is minutes away on a slow machine. */
const FIRST_PAGE_MS = 300_000;

export class Session {
  readonly options: SessionOptions;
  readonly workload: Workload;
  readonly agents: Agent[] = [];
  readonly #sampler = new Sampler();
  readonly #children = new Set<ChildProcess>();
  readonly #stopped = new WeakSet<ChildProcess>();
  #browser: RunningBrowser | null = null;
  #timer: NodeJS.Timeout | null = null;
  #phase = 'start';
  #inspect = false;
  #abort: (error: Error) => void = () => undefined;
  /** Rejects when a limit is reached. Whatever a scenario does is raced with it. */
  readonly limitReached: Promise<never>;

  constructor(workload: Workload, options: SessionOptions) {
    this.workload = workload;
    this.options = options;
    this.limitReached = new Promise<never>((_, reject) => (this.#abort = reject));
    this.limitReached.catch(() => undefined);
    this.#sampler.follow('harness', process.pid);
    this.#timer = setInterval(() => {
      this.#sample();
    }, options.sampleMs);
  }

  /** Has every response read for another agent's revisions. It costs time, so it is asked for. */
  inspectBodies(): void {
    this.#inspect = true;
  }

  write(name: string, value: object): void {
    const file = path.join(this.options.out, `${name}.jsonl`);
    appendFileSync(file, `${JSON.stringify({ at: now(), phase: this.#phase, ...value })}\n`);
  }

  phase(name: string): void {
    this.#sample();
    this.#phase = name;
    this.write('events', { event: 'phase' });
    this.#sample();
  }

  event(event: string, value: object = {}): void {
    this.write('events', { event, ...value });
  }

  /** The harness is an ancestor of all it starts, so its own is what is left without them. */
  #sample(): void {
    const machine = machineUsage();
    const { harness, ...trees } = this.#sampler.sample();
    const others = Object.entries(trees);
    const own = harness && {
      processes: harness.processes - others.reduce((sum, [, each]) => sum + each.processes, 0),
      rssMib: harness.rssMib - others.reduce((sum, [, each]) => sum + each.rssMib, 0),
      pssMib:
        harness.pssMib === null
          ? null
          : harness.pssMib - others.reduce((sum, [, each]) => sum + (each.pssMib ?? 0), 0),
      cpuSeconds: null,
    };
    this.write('resources', { machine, trees: { ...trees, harness: own } });
    if (machine.availableMib < this.options.minAvailableMib) {
      const left = Math.round(machine.availableMib);
      this.event('out-of-room', { availableMib: left });
      this.#abort(new LimitReached('out-of-room', `${left} MiB of memory were left on the machine`));
    }
  }

  routeOf(id: number): Route {
    const pages = this.workload.routes.filter((route) => route.kind === 'page');
    const route = pages[id % pages.length];
    if (route === undefined) throw new Error('the workload has no page to open');
    return route;
  }

  /** Adds a worktree for an agent. Its server is not started. */
  async addAgent(id: number, route = this.routeOf(id)): Promise<Agent> {
    const worktree = await addWorktree(this.options.app, id, this.workload.commands.install);
    const { checkoutMs, installMs } = worktree;
    this.event('worktree', { agent: id, checkoutMs, installMs });
    const { basePort, saveMode, timeoutMs, seed } = this.options;
    const agent = new Agent(worktree, route, basePort + id, this.workload, {
      saveMode,
      timeoutMs,
      seed,
    });
    this.agents.push(agent);
    return agent;
  }

  /** Starts something of an agent's, and follows what it uses under a name. */
  run(
    agent: Agent,
    name: string,
    command: readonly string[] | string,
    env: Record<string, string> = {},
  ): ChildProcess {
    const child = start({
      directory: agent.worktree.directory,
      port: agent.port,
      id: agent.id,
      command,
      env,
      log: path.join(this.options.out, `${name}.log`),
      group: this.options.group,
    });
    this.#children.add(child);
    if (child.pid !== undefined) this.#sampler.follow(name, child.pid);
    child.once('exit', (code, signal) => {
      this.#children.delete(child);
      this.#sampler.unfollow(name);
      const asked = this.#stopped.has(child);
      this.event('exit', { agent: agent.id, name, code, signal, asked });
      if (child === agent.server && !asked) {
        this.#abort(new LimitReached('server-died', `${name} ended with ${signal ?? code}`));
      }
    });
    return child;
  }

  async startServer(agent: Agent, env: Record<string, string> = {}): Promise<number> {
    const command = this.options.serverCommand ?? this.workload.commands.dev;
    const started = performance.now();
    agent.server = this.run(agent, `server-${agent.id}`, command, env);
    await untilAnswering(agent.origin, agent.server, FIRST_PAGE_MS);
    const readyMs = Math.round(performance.now() - started);
    this.event('server-ready', { agent: agent.id, readyMs });
    return readyMs;
  }

  async stopChild(child: ChildProcess | null): Promise<void> {
    if (child === null) return;
    this.#stopped.add(child);
    await stop(child);
  }

  async openPage(agent: Agent): Promise<number> {
    if (this.#browser === null) {
      this.#browser = await openBrowser();
      if (this.#browser.pid !== undefined) this.#sampler.follow('browser', this.#browser.pid);
    }
    const { browser } = this.#browser;
    const selector = this.workload.state?.value ?? null;
    const view = await AgentPage.open(browser, agent.id, selector, this.#inspect);
    const firstPageMs = await agent.open(view, FIRST_PAGE_MS);
    this.event('first-page', {
      agent: agent.id,
      firstPageMs,
      identity: await agent.identity(),
      clockOffsetMs: await view.clockOffsetMs(),
    });
    return firstPageMs;
  }

  /** Worktrees, servers and pages for this many agents: one after another, as people open them. */
  async startAgents(count: number, route?: Route): Promise<Agent[]> {
    const agents: Agent[] = [];
    for (let id = 0; id < count; id += 1) {
      const agent = await this.addAgent(id, route);
      await this.startServer(agent);
      await this.openPage(agent);
      agents.push(agent);
    }
    return agents;
  }

  record(record: EditRecord): EditRecord {
    this.write('edits', record);
    return record;
  }

  /** The next page of its application, by a load of it: compiled if nobody has asked for it. */
  async visit(agent: Agent, route: Route): Promise<number> {
    if (agent.view === null) throw new Error('the agent has no page open');
    const started = performance.now();
    await agent.view.goto(agent.origin + route.url, FIRST_PAGE_MS);
    const ms = Math.round(performance.now() - started);
    this.event('visit', { agent: agent.id, route: route.name, ms });
    return ms;
  }

  async #lastWords(): Promise<void> {
    for (const agent of this.agents) {
      const { view, id } = agent;
      if (view !== null) {
        await view.inspect().catch(() => undefined);
        this.event('traffic', { agent: id, ...view.traffic, leaks: [...new Set(view.leaks)] });
      }
      this.event('disk', { agent: id, ...(await diskUsage(agent.worktree.directory)) });
      const log = path.join(this.options.out, `server-${id}.log`);
      if (!existsSync(log)) continue; // It only had something else to run.
      const restarts = (readFileSync(log, 'utf8').match(/memory threshold, restarting/gu) ?? []).length;
      if (restarts > 0) this.event('memory-restarts', { agent: id, restarts });
    }
    if (this.options.group !== null) {
      this.event('group-kills', { kills: killsIn(this.options.group) });
    }
  }

  async close(): Promise<void> {
    if (this.#timer !== null) clearInterval(this.#timer);
    await this.#lastWords().catch((error: unknown) => {
      this.event('incomplete', { error: String(error) });
    });
    await this.#browser?.close().catch(() => undefined);
    await Promise.all([...this.#children].map((child) => this.stopChild(child)));
  }
}
