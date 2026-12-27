/**
 * Summarizes runs: `summary.json` beside each one's records, and tables of all of them as Markdown.
 *
 *     node src/report.ts results/<run> [results/<run> ...] > results/summary.md
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { EditRecord } from './agent.ts';
import type { MachineUsage, TreeUsage } from './resources.ts';
import { fairness, summarize, type Summary } from './stats.ts';

type Entry<T> = T & { readonly at: number; readonly phase: string };
type Trees = Readonly<Record<string, Omit<TreeUsage, 'cpuSeconds'> & { cpuSeconds: number | null }>>;
type Sample = Entry<{ machine: MachineUsage; trees: Trees }>;
type Event = Entry<Readonly<Record<string, unknown>> & { event: string }>;

interface RunFile {
  readonly label: string;
  readonly scenario: string;
  readonly result: string;
  readonly workload: string;
  readonly worktreesMib: number;
  readonly options: { readonly worktrees: number; readonly memoryLimitMib?: string };
}

export interface EditSummary {
  readonly phase: string;
  readonly kind: string;
  readonly latency: Summary | null;
  readonly attempted: number;
  readonly failed: number;
  /** While the edit was waited for, and between the edit before it having shown and it. */
  readonly fullReloads: number;
  readonly reloadsAfter: number;
  readonly stateLost: number;
  readonly leaked: number;
  /** The median of each agent: the slowest one's, and how even they are. */
  readonly worstAgentMedian: number | null;
  readonly fairness: number | null;
}

export interface UsageSummary {
  readonly phase: string;
  readonly seconds: number;
  /** The most the servers held between them in one sample, and the same of the rest. */
  readonly serversPeakMib: number;
  /** And what they held as the phase ended. */
  readonly serversLastMib: number;
  readonly backgroundPeakMib: number;
  readonly browserPeakMib: number;
  readonly harnessPeakMib: number;
  readonly availableLeastMib: number;
  readonly serversCpuSeconds: number;
  /** Of all processors, whatever ran on them. */
  readonly machineBusyShare: number | null;
}

function read<T>(run: string, name: string): Entry<T>[] {
  const file = path.join(run, `${name}.jsonl`);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Entry<T>);
}

export function summarizeEdits(records: readonly Entry<EditRecord>[]): EditSummary[] {
  const groups = Map.groupBy(records, ({ phase, kind }) => JSON.stringify([phase, kind]));
  return [...groups].map(([key, edits]) => {
    const [phase, kind] = JSON.parse(key) as [string, string];
    const latencies = (of: readonly EditRecord[]): number[] =>
      of.flatMap(({ ok, latencyMs }) => (ok && latencyMs !== null ? [latencyMs] : []));
    const medians = [...Map.groupBy(edits, ({ agent }) => agent).values()].flatMap(
      (own) => summarize(latencies(own))?.median ?? [],
    );
    return {
      phase,
      kind,
      latency: summarize(latencies(edits)),
      attempted: edits.length,
      failed: edits.filter(({ ok }) => !ok).length,
      fullReloads: edits.filter(({ fullReload }) => fullReload).length,
      reloadsAfter: edits.filter(({ reloadedBefore }) => reloadedBefore).length,
      stateLost: edits.filter(({ stateKept }) => stateKept === false).length,
      leaked: edits.filter(({ leaked }) => leaked.length > 0).length,
      worstAgentMedian: medians.length === 0 ? null : Math.max(...medians),
      fairness: medians.length < 2 ? null : fairness(medians),
    };
  });
}

function sizeOf(tree: Trees[string]): number {
  return tree.pssMib ?? tree.rssMib;
}

const others = new Set(['browser', 'harness']);
const isServer = (name: string): boolean => name.startsWith('server-');

export function summarizeUsage(samples: readonly Sample[]): UsageSummary[] {
  return [...Map.groupBy(samples, ({ phase }) => phase)].map(([phase, own]) => {
    const held = ({ trees }: Sample, wanted: (name: string) => boolean): number =>
      Object.entries(trees)
        .filter(([name]) => wanted(name))
        .reduce((sum, [, tree]) => sum + sizeOf(tree), 0);
    const peak = (wanted: (name: string) => boolean): number =>
      Math.max(...own.map((sample) => held(sample, wanted)));
    // A server that started within the phase is counted from its first sample on.
    const cpu = new Map<string, { first: number; last: number }>();
    for (const { trees } of own) {
      for (const [name, { cpuSeconds }] of Object.entries(trees)) {
        if (!isServer(name) || cpuSeconds === null) continue;
        cpu.set(name, { first: cpu.get(name)?.first ?? cpuSeconds, last: cpuSeconds });
      }
    }
    const [first, last] = [own.at(0), own.at(-1)];
    const seconds = first === undefined || last === undefined ? 0 : (last.at - first.at) / 1000;
    const busy = (last?.machine.busySeconds ?? 0) - (first?.machine.busySeconds ?? 0);
    const share = busy / (seconds * (first?.machine.cpus ?? 1));
    return {
      phase,
      seconds: +seconds.toFixed(1),
      serversPeakMib: peak(isServer),
      serversLastMib: last === undefined ? 0 : held(last, isServer),
      backgroundPeakMib: peak((name) => !isServer(name) && !others.has(name)),
      browserPeakMib: peak((name) => name === 'browser'),
      harnessPeakMib: peak((name) => name === 'harness'),
      availableLeastMib: Math.round(Math.min(...own.map(({ machine }) => machine.availableMib))),
      serversCpuSeconds: +[...cpu.values()]
        .reduce((sum, each) => sum + each.last - each.first, 0)
        .toFixed(1),
      machineBusyShare: seconds < 1 || first?.machine.busySeconds == null ? null : +share.toFixed(2),
    };
  });
}

function table(head: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const line = (cells: readonly unknown[]): string =>
    `| ${cells.map((cell) => String(cell ?? '–')).join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

const NOTED = new Set(['joined', 'resumed', 'out-of-room', 'group-kills', 'memory-restarts']);

function report(run: string): string {
  const about = JSON.parse(readFileSync(path.join(run, 'run.json'), 'utf8')) as RunFile;
  const events = read<Event>(run, 'events');
  const edits = summarizeEdits(read<EditRecord>(run, 'edits'));
  const usage = summarizeUsage(read<Sample>(run, 'resources'));
  const crashes = events.filter(({ event, name, asked }) => {
    return event === 'exit' && asked === false && String(name).startsWith('server-');
  });
  const leaks = events.flatMap(({ event, leaks: seen }) =>
    event === 'traffic' && Array.isArray(seen) ? (seen as string[]) : [],
  );
  const wrongServer = events.filter(({ event, identity, agent }) => {
    return event === 'first-page' && identity !== null && identity !== `agent-${String(agent)}`;
  });
  const noted = events.filter(({ event }) => NOTED.has(event));
  const summary = {
    ...about,
    edits,
    usage,
    serverCrashes: crashes.length,
    isolationViolations: leaks.length + wrongServer.length + edits.reduce((n, e) => n + e.leaked, 0),
    leaks,
    noted,
  };
  writeFileSync(path.join(run, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);

  const { worktrees, memoryLimitMib } = about.options;
  const limit = memoryLimitMib === undefined ? '' : `, servers limited to ${memoryLimitMib} MiB`;
  return `## ${about.workload}, ${about.scenario}, ${worktrees} worktree(s)${limit} (${about.label})

${about.result}. Server crashes: ${crashes.length}. Isolation violations: ${summary.isolationViolations}. Worktrees on disk, shared files once: ${about.worktreesMib} MiB.

${table(
  ['Phase', 'Edit', 'n', 'median ms', 'p90', 'p95', 'p99', 'max', 'failed', 'reloads', 'reloads after', 'state lost', 'slowest agent, median', 'fairness'],
  edits.map((e) => [
    e.phase,
    e.kind,
    e.latency?.n ?? 0,
    e.latency?.median,
    e.latency?.p90,
    e.latency?.p95,
    e.latency?.p99,
    e.latency?.max,
    e.failed,
    e.fullReloads,
    e.reloadsAfter,
    e.stateLost,
    e.worstAgentMedian,
    e.fairness,
  ]),
)}

${table(
  ['Phase', 's', 'servers, peak MiB', 'at its end', 'background', 'browser', 'harness', 'least available', 'servers, CPU s', 'machine busy'],
  usage.map((u) => [
    u.phase,
    u.seconds,
    u.serversPeakMib,
    u.serversLastMib,
    u.backgroundPeakMib,
    u.browserPeakMib,
    u.harnessPeakMib,
    u.availableLeastMib,
    u.serversCpuSeconds,
    u.machineBusyShare,
  ]),
)}
${noted.map(({ at: _, ...event }) => `\n- \`${JSON.stringify(event)}\``).join('')}
`;
}

if (import.meta.main) {
  const runs = process.argv.slice(2);
  if (runs.length === 0) throw new Error('name the runs to summarize');
  console.log(runs.map(report).join('\n'));
}
