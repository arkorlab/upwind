/** What the agents do, by the name each scenario is asked for with. */
import type { ChildProcess } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

import type { Agent, EditRecord } from './agent.ts';
import { randomFrom, seedOf } from './random.ts';
import type { Session } from './session.ts';

type Scenario = (session: Session) => Promise<void>;

/** Every kind once, and not counted: what an edit takes the first time is another measurement. */
async function warmUp(session: Session, agents: readonly Agent[], kinds: readonly string[]) {
  session.phase('warm-up');
  await Promise.all(
    agents.map(async (agent) => {
      for (const kind of kinds) session.record(await agent.edit(kind));
    }),
  );
}

/** The kinds in turn, `rounds` times each, by one agent. */
async function editing(session: Session, agent: Agent, rounds: number): Promise<void> {
  const { kinds, pauseMs } = session.options;
  for (let round = 0; round < rounds; round += 1) {
    for (const kind of kinds) {
      session.record(await agent.edit(kind));
      await sleep(pauseMs);
    }
  }
}

function first(agents: readonly Agent[]): Agent {
  const [agent] = agents;
  if (agent === undefined) throw new Error('--worktrees has to be 1 or more');
  return agent;
}

/** A: every server runs, and one agent edits. */
async function idle(session: Session): Promise<void> {
  const agents = await session.startAgents(session.options.worktrees);
  await warmUp(session, [first(agents)], session.options.kinds);
  session.phase('one-edits');
  await editing(session, first(agents), session.options.edits);
}

/** Every agent saves at the same moment, `rounds` times for each kind. */
async function together(
  session: Session,
  agents: readonly Agent[],
  edit: (agent: Agent, kind: string) => Promise<EditRecord>,
): Promise<void> {
  const { kinds, edits, pauseMs } = session.options;
  for (let round = 0; round < edits; round += 1) {
    for (const kind of kinds) {
      const records = await Promise.all(agents.map((agent) => edit(agent, kind)));
      for (const record of records) session.record(record);
      await sleep(pauseMs);
    }
  }
}

/** B: every agent edits its own route, all at once. */
async function simultaneous(session: Session): Promise<void> {
  const agents = await session.startAgents(session.options.worktrees);
  await warmUp(session, agents, session.options.kinds);
  session.phase('all-edit');
  await together(session, agents, (agent, kind) => agent.edit(kind));
}

/** C: every agent works through turns of several files, each at its own pace. */
async function bursts(session: Session): Promise<void> {
  const { edits, seed } = session.options;
  const agents = await session.startAgents(session.options.worktrees);
  session.phase('warm-up');
  for (const agent of agents) session.record(await agent.burst());
  session.phase('bursts');
  await Promise.all(
    agents.map(async (agent) => {
      const random = randomFrom(seedOf(seed, `pace of ${agent.id}`));
      for (let turn = 0; turn < edits; turn += 1) {
        session.record(await agent.burst());
        await sleep(200 + random() * 1800);
      }
    }),
  );
}

/** Repeats a command in a worktree until told not to. */
async function keepRunning(
  session: Session,
  agent: Agent,
  name: string,
  command: readonly string[],
  until: AbortSignal,
): Promise<void> {
  while (!until.aborted) {
    const started = performance.now();
    const child: ChildProcess = session.run(agent, name, command);
    const code = await new Promise<number | null>((resolve) => {
      child.once('exit', resolve);
      until.addEventListener('abort', () => void session.stopChild(child), { once: true });
    });
    session.event('background', {
      name,
      code,
      ms: Math.round(performance.now() - started),
      cutShort: until.aborted,
    });
    await sleep(100);
  }
}

/** Loads one page after another in a worktree's own server, as an integration test does. */
async function keepBrowsing(session: Session, agent: Agent, until: AbortSignal): Promise<void> {
  const pages = session.workload.routes.filter((route) => route.kind === 'page').slice(0, 20);
  while (!until.aborted) {
    for (const route of pages) if (!until.aborted) await session.visit(agent, route);
  }
}

/** D: agents edit alone, and then while other worktrees build, check types, test and browse. */
async function mixed(session: Session): Promise<void> {
  const { worktrees, kinds, edits, background } = session.options;
  const agents = await session.startAgents(worktrees);
  const others: [string, Agent][] = [];
  for (const [at, name] of background.entries()) {
    const agent = await session.addAgent(worktrees + at);
    if (name === 'browse') {
      await session.startServer(agent);
      await session.openPage(agent);
    }
    others.push([name, agent]);
  }
  await warmUp(session, agents, kinds);
  session.phase('without-background');
  await Promise.all(agents.map((agent) => editing(session, agent, edits)));

  session.phase('with-background');
  const done = new AbortController();
  const running = others.map(([name, agent]) => {
    if (name === 'browse') return keepBrowsing(session, agent, done.signal);
    const command = session.workload.commands[name as 'build' | 'typecheck' | 'test'];
    if (command === undefined) throw new Error(`the workload has no command for ${name}`);
    return keepRunning(session, agent, name, command, done.signal);
  });
  await sleep(1000);
  await Promise.all(agents.map((agent) => editing(session, agent, edits)));
  done.abort();
  await Promise.all(running);
}

/** E: worktrees are added while others are in use, without Next.js's seeded cache and with it. */
async function newAgent(session: Session): Promise<void> {
  const { worktrees, kinds, edits } = session.options;
  const agents = await session.startAgents(worktrees);
  const busy = first(agents);
  await warmUp(session, [busy], kinds);
  session.phase('before');
  await editing(session, busy, edits);
  for (const [at, seeded] of [false, true].entries()) {
    session.phase(seeded ? 'joins-seeded' : 'joins-cold');
    let joined = false;
    const meanwhile = (async () => {
      while (!joined) await editing(session, busy, 1);
    })();
    const started = performance.now();
    // The route the busy agent has open: what a seeded cache has already compiled.
    const agent = await session.addAgent(worktrees + at, busy.route);
    const readyMs = await session.startServer(agent, seeded ? { WORKLOAD_SEED_CACHE: '1' } : {});
    const firstPageMs = await session.openPage(agent);
    session.event('joined', {
      agent: agent.id,
      seeded,
      checkoutMs: agent.worktree.checkoutMs,
      installMs: agent.worktree.installMs,
      readyMs,
      firstPageMs,
      totalMs: Math.round(performance.now() - started),
    });
    joined = true;
    await meanwhile;
  }
  session.phase('after');
  await editing(session, busy, edits);
}

/** F: hours of work in minutes: edits, pages never opened before, and pauses. */
async function sustained(session: Session): Promise<void> {
  const { kinds, minutes, seed, worktrees } = session.options;
  const agents = await session.startAgents(worktrees);
  await warmUp(session, agents, kinds);
  session.phase('sustained');
  const deadline = performance.now() + minutes * 60_000;
  const pages = session.workload.routes.filter((route) => route.kind === 'page');
  await Promise.all(
    agents.map(async (agent) => {
      const random = randomFrom(seedOf(seed, `day of ${agent.id}`));
      let next = agent.id;
      while (performance.now() < deadline) {
        const choice = random();
        if (choice < 0.75) {
          const kind = kinds[Math.floor(random() * kinds.length)] ?? 'client-text';
          session.record(await agent.edit(kind));
        } else if (choice < 0.95) {
          next += 1;
          const page = pages[next % pages.length];
          if (page !== undefined) await session.visit(agent, page);
          // Back to its own, where its edits show.
          await session.visit(agent, agent.route);
        } else {
          await sleep(3000 + random() * 5000);
        }
        await sleep(300 + random() * 700);
      }
    }),
  );
  session.phase('at-rest');
  await sleep(20_000);
}

/** G: every agent changes the files of the same route, and nothing of one reaches another. */
async function isolation(session: Session): Promise<void> {
  session.inspectBodies();
  const agents = await session.startAgents(session.options.worktrees, session.routeOf(0));
  await warmUp(session, agents, session.options.kinds);
  session.phase('same-files');
  await together(session, agents, (agent, kind) => agent.edit(kind));
}

/** Every kind of edit the workload has, by one agent: the baseline the others are held against. */
async function edits(session: Session): Promise<void> {
  const { options } = session;
  const agent = first(await session.startAgents(options.worktrees));
  const has = (kind: string): boolean => session.workload.edits.some((each) => each.kind === kind);
  await warmUp(session, [agent], options.kinds);
  session.phase('edits');
  await editing(session, agent, options.edits);
  if (has('client-text')) {
    session.phase('rapid');
    for (let at = 0; at < options.edits; at += 1) {
      session.record(await agent.rapid('client-text', 5, 40));
      await sleep(options.pauseMs);
    }
  }
}

/** One server and more and more of its pages: what a session holds is what has been opened in it. */
async function sweep(session: Session): Promise<void> {
  const agent = first(await session.startAgents(1));
  const pages = session.workload.routes.filter((route) => route.kind === 'page');
  for (const [at, route] of pages.slice(1, session.options.routes).entries()) {
    const opened = at + 1;
    if (at === 0 || opened % 10 === 0) session.phase(`routes-${opened + 1}-${Math.ceil((opened + 1) / 10) * 10}`);
    await session.visit(agent, route);
  }
  session.phase('at-rest');
  await sleep(30_000);
}

/** A server is stopped with its page left open, and started again when the agent is back. */
async function suspension(session: Session): Promise<void> {
  const { edits: rounds, worktrees } = session.options;
  const agents = await session.startAgents(worktrees);
  await warmUp(session, agents, ['client-text', 'server-text']);
  // Turbopack writes what it has compiled to disk once it has been idle for some seconds.
  await sleep(10_000);
  for (let round = 0; round < rounds; round += 1) {
    session.phase('suspended');
    const { server } = first(agents);
    const stopping = performance.now();
    await session.stopChild(server);
    const stopMs = Math.round(performance.now() - stopping);
    await sleep(3000);
    session.phase('resumed');
    const started = performance.now();
    const readyMs = await session.startServer(first(agents));
    const record = session.record(await first(agents).edit('client-text'));
    session.event('resumed', {
      stopMs,
      readyMs,
      firstEditSeenMs: record.ok ? Math.round(performance.now() - started) : null,
      fullReload: record.fullReload,
    });
    await sleep(10_000);
  }
}

export const SCENARIOS: Readonly<Record<string, Scenario>> = {
  edits,
  idle,
  simultaneous,
  bursts,
  mixed,
  'new-agent': newAgent,
  sustained,
  isolation,
  sweep,
  suspension,
};
