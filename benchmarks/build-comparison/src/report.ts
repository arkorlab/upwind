/**
 * Turns `results.json` into `summary.json` and `summary.md`.
 *
 *   node src/report.ts <results-directory>
 *
 * Nothing here measures anything. It counts the runs that passed every stage, takes the median and
 * the range of each measurement over those alone, and writes the tables. A run that failed is
 * listed by name with the stage it failed at; it contributes to no number.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { GroupSize } from './lib/artifacts.ts';
import { type Spread, spreadOf } from './lib/stats.ts';
import { FEATURES, type FixtureName } from './probes/index.ts';
import type { Results } from './results.ts';
import type { RunRecord, Scenario } from './run-case.ts';
import type { TargetName } from './targets/types.ts';

const KIB = 1024;
const MIB = KIB * KIB;
const MS_PER_S = 1000;

const SCENARIO_TITLES: Readonly<Record<Scenario, string>> = {
  clean: 'Clean build (no output, no cache)',
  cached: 'Rebuild with caches, nothing changed',
  edit: 'Rebuild after one source file changed',
};

const FEATURE_TITLES: Readonly<Record<string, string>> = {
  'static-page': 'Static page',
  'cookie-page': 'Cookie-dependent page',
  'og-image': 'Dynamic OG image',
  'static-shell-first': 'Static shell arrives first',
  streaming: 'Dynamic content streams',
  'cache-components': 'Cache Components (`"use cache"`)',
  'tag-revalidation': 'Revalidation by tag',
  assets: 'Client assets load (harness check)',
  'source-edit': 'Build reflects the source (harness check)',
  hydration: 'Page hydrates in Chromium (harness check)',
};

export interface TimingSummary {
  readonly fixture: FixtureName;
  readonly scenario: Scenario;
  readonly target: TargetName;
  readonly attempted: number;
  readonly ok: number;
  readonly failures: readonly { id: string; status: string; failure: string | null }[];
  readonly frameworkMs: Spread | null;
  readonly adapterMs: Spread | null;
  readonly otherMs: Spread | null;
  readonly totalMs: Spread | null;
  readonly peakTreeRssBytes: Spread | null;
  readonly maxProcessRssBytes: Spread | null;
  readonly splitMethod: string | null;
  /** Each build command on its own, over the same runs. */
  readonly steps: readonly {
    readonly name: string;
    readonly wallMs: Spread | null;
    readonly peakTreeRssBytes: Spread | null;
  }[];
}

export interface ArtifactSummary {
  readonly fixture: FixtureName;
  readonly target: TargetName;
  /**
   * Whether these are builds that passed every stage. Where none did, the one build of the
   * preflight is weighed all the same and marked: it shows what the target wrote, and is compared
   * with nothing.
   */
  readonly counted: boolean;
  readonly runs: number;
  readonly workerBytes: Spread | null;
  readonly workerJsBytes: Spread | null;
  readonly workerOtherBytes: Spread | null;
  readonly workerGzipBytes: Spread | null;
  readonly workerFiles: Spread | null;
  readonly assetsBytes: Spread | null;
  readonly assetsGzipBytes: Spread | null;
  readonly assetsFiles: Spread | null;
  readonly largestFileBytes: Spread | null;
  readonly largestFile: { label: string; group: string; bytes: number } | null;
  readonly largestWorkerFile: { label: string; bytes: number } | null;
  /** The Workers a deployment is made of, where it is more than one, as the last build had them. */
  readonly workerParts: readonly {
    label: string;
    files: number;
    bytes: number;
    jsBytes: number;
    gzipBytes: number;
  }[];
  readonly reference: readonly (GroupSize & { label: string })[];
  readonly notes: readonly string[];
}

export interface FeatureSummary {
  readonly fixture: FixtureName;
  readonly target: TargetName;
  readonly status: string;
  readonly failure: string | null;
  readonly features: Readonly<
    Record<string, { ok: boolean; skipped: string | null; firstFailure: string | null }>
  >;
}

export interface Summary {
  readonly schemaVersion: 1;
  readonly source: string;
  readonly features: readonly FeatureSummary[];
  readonly timings: readonly TimingSummary[];
  readonly artifacts: readonly ArtifactSummary[];
}

function spread(values: readonly (number | null | undefined)[]): Spread | null {
  return spreadOf(values.filter((value): value is number => typeof value === 'number')) ?? null;
}

function okRuns(runs: readonly RunRecord[]): RunRecord[] {
  return runs.filter((run) => run.status === 'ok');
}

export function summarise(results: Results, source: string): Summary {
  const features: FeatureSummary[] = results.preflight.map((run) => ({
    fixture: run.fixture,
    target: run.target,
    status: run.status,
    failure: run.failure,
    features: Object.fromEntries(
      (run.verification?.features ?? []).map((feature) => {
        const failed = feature.checks.find((check) => !check.ok);
        return [
          feature.feature,
          {
            ok: feature.ok,
            skipped: feature.skipped ?? null,
            firstFailure: failed === undefined ? null : `${failed.name}: ${failed.detail}`,
          },
        ];
      }),
    ),
  }));

  const timings: TimingSummary[] = [];
  const artifacts: ArtifactSummary[] = [];
  for (const fixture of results.settings.fixtures) {
    for (const target of results.settings.targets) {
      const ofApp = results.runs.filter((run) => run.fixture === fixture && run.target === target);
      for (const scenario of results.settings.scenarios) {
        const attempted = ofApp.filter((run) => run.scenario === scenario);
        if (attempted.length === 0) {
          continue;
        }
        const ok = okRuns(attempted);
        timings.push({
          fixture,
          scenario,
          target,
          attempted: attempted.length,
          ok: ok.length,
          failures: attempted
            .filter((run) => run.status !== 'ok')
            .map((run) => ({ id: run.id, status: run.status, failure: run.failure })),
          frameworkMs: spread(ok.map((run) => run.build?.frameworkMs)),
          adapterMs: spread(ok.map((run) => run.build?.adapterMs)),
          otherMs: spread(ok.map((run) => run.build?.otherMs)),
          totalMs: spread(ok.map((run) => run.build?.totalMs)),
          peakTreeRssBytes: spread(ok.map((run) => run.build?.peakTreeRssBytes)),
          maxProcessRssBytes: spread(ok.map((run) => run.build?.maxProcessRssBytes)),
          splitMethod: ok[0]?.build?.splitMethod ?? null,
          steps: (ok[0]?.build?.steps ?? []).map((step, index) => ({
            name: step.name,
            wallMs: spread(ok.map((run) => run.build?.steps[index]?.wallMs)),
            peakTreeRssBytes: spread(ok.map((run) => run.build?.steps[index]?.peakTreeRssBytes)),
          })),
        });
      }
      // Sizes come from every run that passed, timed or not: the preflight build is as good a
      // build to weigh as any other.
      const preflight = results.preflight.filter(
        (run) => run.fixture === fixture && run.target === target,
      );
      const passed = okRuns([...preflight, ...ofApp]);
      const counted = passed.length > 0;
      const measured = counted ? passed : preflight.filter((run) => run.artifacts !== null);
      const last = measured.at(-1)?.artifacts ?? null;
      if (last === null) {
        continue;
      }
      artifacts.push({
        fixture,
        target,
        counted,
        runs: measured.length,
        workerBytes: spread(measured.map((run) => run.artifacts?.worker?.bytes)),
        workerJsBytes: spread(measured.map((run) => run.artifacts?.worker?.jsBytes)),
        workerOtherBytes: spread(measured.map((run) => run.artifacts?.worker?.otherBytes)),
        workerGzipBytes: spread(measured.map((run) => run.artifacts?.worker?.gzipBytes)),
        workerFiles: spread(measured.map((run) => run.artifacts?.worker?.files)),
        assetsBytes: spread(measured.map((run) => run.artifacts?.assets.bytes)),
        assetsGzipBytes: spread(measured.map((run) => run.artifacts?.assets.gzipBytes)),
        assetsFiles: spread(measured.map((run) => run.artifacts?.assets.files)),
        largestFileBytes: spread(measured.map((run) => run.artifacts?.largestFile?.bytes)),
        largestFile:
          last.largestFile === undefined
            ? null
            : {
                label: last.largestFile.label,
                group: last.largestFile.group,
                bytes: last.largestFile.bytes,
              },
        largestWorkerFile:
          last.worker?.largest === undefined
            ? null
            : { label: last.worker.largest.label, bytes: last.worker.largest.bytes },
        workerParts: (last.worker?.parts ?? []).map((part) => ({
          label: part.label,
          files: part.files,
          bytes: part.bytes,
          jsBytes: part.jsBytes,
          gzipBytes: part.gzipBytes,
        })),
        reference: last.reference,
        notes: last.notes,
      });
    }
  }
  return { schemaVersion: 1, source, features, timings, artifacts };
}

function seconds(ms: number): string {
  return (ms / MS_PER_S).toFixed(2);
}

function formatMs(value: Spread | null): string {
  if (value === null) {
    return '—';
  }
  return `${seconds(value.median)} s (${seconds(value.min)}–${seconds(value.max)})`;
}

function bytes(value: number): string {
  if (value >= MIB) {
    return `${(value / MIB).toFixed(2)} MiB`;
  }
  return `${(value / KIB).toFixed(1)} KiB`;
}

function formatBytes(value: Spread | null): string {
  if (value === null) {
    return '—';
  }
  // A build id or a timestamp moves a size by a few bytes; a range that rounds to one number is
  // that number.
  if (bytes(value.min) === bytes(value.max)) {
    return bytes(value.median);
  }
  return `${bytes(value.median)} (${bytes(value.min)}–${bytes(value.max)})`;
}

function formatMemory(value: Spread | null): string {
  if (value === null) {
    return '—';
  }
  const mib = (amount: number): string => String(Math.round(amount / MIB));
  return `${mib(value.median)} MiB (${mib(value.min)}–${mib(value.max)})`;
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map((row) => line(row))].join('\n');
}

function escapeCell(text: string): string {
  return text.replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function titleOf(results: Results, target: TargetName): string {
  return results.targets.find((candidate) => candidate.name === target)?.title ?? target;
}

function versionsSection(results: Results): string {
  const rows = results.targets.map((target) => {
    const app = results.apps.find((candidate) => candidate.target === target.name);
    const versions = Object.entries(app?.versions ?? {})
      .map(([name, version]) => `\`${name}@${version ?? 'missing'}\``)
      .join(', ');
    return [
      target.title,
      versions,
      target.bundler,
      target.buildCommands.map((step) => `\`${step.command}\``).join(' then '),
      target.localServer,
    ];
  });
  return table(['Target', 'Installed', 'Bundler', 'Build', 'Served locally by'], rows);
}

function featureSection(results: Results, summary: Summary, fixture: FixtureName): string {
  const names = [...FEATURES[fixture], 'assets', 'source-edit', 'hydration'];
  const of = (target: TargetName) =>
    summary.features.find((entry) => entry.fixture === fixture && entry.target === target);
  const rows = names.map((feature) => [
    FEATURE_TITLES[feature] ?? feature,
    ...results.settings.targets.map((target) => {
      const entry = of(target);
      const cell = entry?.features[feature];
      if (cell === undefined) {
        return entry === undefined ? '—' : `not reached (${entry.status})`;
      }
      if (cell.skipped !== null) {
        return 'not run';
      }
      return cell.ok ? 'pass' : '**FAIL**';
    }),
  ]);
  const lines = [
    table(['Feature', ...results.settings.targets.map((target) => titleOf(results, target))], rows),
  ];
  const failures: string[] = [];
  for (const target of results.settings.targets) {
    const entry = of(target);
    if (entry === undefined) {
      continue;
    }
    if (Object.keys(entry.features).length === 0 && entry.status !== 'ok') {
      failures.push(`- **${titleOf(results, target)}** — ${entry.status}: ${entry.failure ?? ''}`);
    }
    for (const [feature, cell] of Object.entries(entry.features)) {
      if (!cell.ok) {
        failures.push(
          `- **${titleOf(results, target)}**, ${FEATURE_TITLES[feature] ?? feature} — ${cell.firstFailure ?? 'failed'}`,
        );
      }
    }
  }
  if (failures.length > 0) {
    lines.push('', 'First failing check of each failure:', '', ...failures);
  }
  return lines.join('\n');
}

function changesSection(results: Results): string {
  const lines: string[] = [];
  for (const target of results.targets) {
    lines.push(`### ${target.title}`, '', target.summary, '');
    for (const fixture of results.settings.fixtures) {
      const files = target.overlay[fixture] ?? [];
      lines.push(
        files.length === 0
          ? `- \`${fixture}\`: no file added or replaced.`
          : `- \`${fixture}\`: ${files.map((file) => `\`${file.path}\` (${file.kind})`).join(', ')}.`,
      );
    }
    lines.push('');
    if (target.changes.length > 0) {
      lines.push(
        table(
          ['Kind', 'Fixture', 'Change', 'Why'],
          target.changes.map((change) => [
            change.kind,
            change.fixture ?? 'both',
            escapeCell(change.what),
            escapeCell(change.why),
          ]),
        ),
        '',
      );
    }
    if (target.gaps.length > 0) {
      lines.push('Not supported:', '');
      for (const gap of target.gaps) {
        lines.push(
          `- \`${gap.fixture}\` — ${FEATURE_TITLES[gap.feature] ?? gap.feature}: ${gap.why}`,
        );
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

function timingSection(results: Results, summary: Summary, fixture: FixtureName): string {
  const lines: string[] = [];
  for (const scenario of results.settings.scenarios) {
    const rows = summary.timings.filter(
      (entry) => entry.fixture === fixture && entry.scenario === scenario,
    );
    if (rows.length === 0) {
      continue;
    }
    const baseline = rows.find((entry) => entry.target === 'next')?.totalMs?.median;
    lines.push(
      `#### ${SCENARIO_TITLES[scenario]}`,
      '',
      table(
        [
          'Target',
          'Framework build',
          'Adapter work',
          'Outside both',
          'Total',
          'Total vs Next.js',
          'Peak RSS, process tree',
          'Peak RSS, largest process',
          'Runs counted',
        ],
        rows.map((entry) => {
          const total = entry.totalMs?.median;
          const versus =
            baseline === undefined || total === undefined || entry.target === 'next'
              ? '—'
              : `${total >= baseline ? '+' : '−'}${seconds(Math.abs(total - baseline))} s (×${(total / baseline).toFixed(2)})`;
          return [
            titleOf(results, entry.target),
            formatMs(entry.frameworkMs),
            entry.adapterMs === null ? 'none' : formatMs(entry.adapterMs),
            entry.otherMs === null ? 'not separable' : formatMs(entry.otherMs),
            formatMs(entry.totalMs),
            versus,
            formatMemory(entry.peakTreeRssBytes),
            formatMemory(entry.maxProcessRssBytes),
            `${entry.ok} of ${entry.attempted}`,
          ];
        }),
      ),
      '',
    );
    const multiStep = rows.filter((entry) => entry.steps.length > 1);
    if (multiStep.length > 0) {
      lines.push(
        'Builds made of more than one command, command by command:',
        '',
        table(
          ['Target', 'Command', 'Wall time', 'Peak RSS, process tree'],
          multiStep.flatMap((entry) =>
            entry.steps.map((step) => [
              titleOf(results, entry.target),
              `\`${step.name}\``,
              formatMs(step.wallMs),
              formatMemory(step.peakTreeRssBytes),
            ]),
          ),
        ),
        '',
      );
    }
  }
  return lines.join('\n');
}

const ARTIFACT_HEADER = [
  'Target',
  'Worker, all modules',
  'Worker JS only',
  'Worker gzip',
  'Assets',
  'Assets gzip',
  'Largest single file',
  'Builds weighed',
];

function artifactRow(results: Results, entry: ArtifactSummary): string[] {
  return [
    titleOf(results, entry.target),
    entry.workerBytes === null
      ? 'no Worker'
      : `${formatBytes(entry.workerBytes)} in ${entry.workerFiles?.median ?? '?'} files`,
    formatBytes(entry.workerJsBytes),
    formatBytes(entry.workerGzipBytes),
    `${formatBytes(entry.assetsBytes)} in ${entry.assetsFiles?.median ?? '?'} files`,
    formatBytes(entry.assetsGzipBytes),
    entry.largestFile === null
      ? '—'
      : `${bytes(entry.largestFile.bytes)} \`${escapeCell(entry.largestFile.label)}\` (${entry.largestFile.group})`,
    String(entry.runs),
  ];
}

function artifactSection(results: Results, summary: Summary, fixture: FixtureName): string {
  const rows = summary.artifacts.filter((entry) => entry.fixture === fixture);
  const counted = rows.filter((entry) => entry.counted);
  const uncounted = rows.filter((entry) => !entry.counted);
  const lines = [
    table(
      ARTIFACT_HEADER,
      counted.map((entry) => artifactRow(results, entry)),
    ),
  ];
  if (uncounted.length > 0) {
    lines.push(
      '',
      'For reference only — these builds failed a functional check above, so what they weigh is the weight of a build that does less, and is compared with nothing:',
      '',
      table(
        ARTIFACT_HEADER,
        uncounted.map((entry) => artifactRow(results, entry)),
      ),
    );
  }
  const notes: string[] = [];
  for (const entry of rows) {
    for (const note of entry.notes) {
      notes.push(`- **${titleOf(results, entry.target)}** — ${note}`);
    }
    if (entry.workerParts.length > 1) {
      for (const part of entry.workerParts) {
        notes.push(
          `- **${titleOf(results, entry.target)}** — ${part.label}: ${bytes(part.bytes)} in ${part.files} modules (JavaScript ${bytes(part.jsBytes)}), ${bytes(part.gzipBytes)} gzipped.`,
        );
      }
    }
    for (const group of entry.reference) {
      notes.push(
        `- **${titleOf(results, entry.target)}** — ${group.label}: ${bytes(group.bytes)} in ${group.files} files, ${bytes(group.gzipBytes)} gzipped.`,
      );
    }
  }
  if (notes.length > 0) {
    lines.push('', ...notes);
  }
  return lines.join('\n');
}

function failureSection(results: Results): string {
  const lines: string[] = [];
  if (results.excluded.length > 0) {
    lines.push(
      results.settings.includeMismatched
        ? 'Failed the preflight (timed anyway, because `--include-mismatched` was given; every such run is listed below as failed, and none is counted):'
        : 'Left out of the timed runs, because the preflight did not pass:',
      '',
    );
    for (const entry of results.excluded) {
      lines.push(
        `- \`${entry.fixture}\` on **${titleOf(results, entry.target)}** — ${entry.reason}`,
      );
    }
    lines.push('');
  }
  const failed = results.runs.filter((run) => run.status !== 'ok');
  if (failed.length === 0) {
    lines.push(`Every one of the ${results.runs.length} timed runs passed every stage.`);
  } else {
    lines.push(
      `${failed.length} of ${results.runs.length} timed runs failed. None of them is in any number above.`,
      '',
      table(
        ['Run', 'Failed at', 'Why'],
        failed.map((run) => [`\`${run.id}\``, run.status, escapeCell(run.failure ?? '')]),
      ),
    );
  }
  return lines.join('\n');
}

export function renderMarkdown(results: Results, summary: Summary): string {
  const { environment } = results;
  const lines = [
    '# Build comparison: Next.js, Upwind, OpenNext, vinext',
    '',
    `Generated by \`src/report.ts\` from \`${summary.source}\`. Do not edit: run the benchmark again instead.`,
    '',
    `- Measured ${results.startedAt} to ${results.finishedAt ?? '(unfinished)'}`,
    `- ${environment.os ?? environment.platform}, kernel ${environment.kernel}, ${environment.arch}; ${environment.logicalCpus} logical CPUs (${environment.cpuModel ?? 'unknown model'}); ${(environment.totalMemoryBytes / (KIB * MIB)).toFixed(1)} GiB of memory`,
    `- Node.js ${environment.node}, npm ${environment.npm ?? 'unknown'}; \`NODE_OPTIONS\` ${environment.nodeOptions === undefined ? 'unset' : `\`${environment.nodeOptions}\``}, inherited by every build`,
    `- Harness at commit \`${environment.commit ?? 'unknown'}\`${environment.commitDirty === true ? ' with uncommitted changes' : ''}`,
    `- ${results.settings.rounds} rounds; order: ${results.settings.order}`,
    '- Times are wall-clock medians with the range in parentheses, over the runs that passed every stage. Sizes are KiB and MiB (powers of 1024).',
    '',
    '## What was built',
    '',
    versionsSection(results),
    '',
    '## Does each build work?',
    '',
    'One clean build of each fixture on each target, served locally and probed, before anything was timed.',
    '',
  ];
  for (const fixture of results.settings.fixtures) {
    lines.push(`### Fixture \`${fixture}\``, '', featureSection(results, summary, fixture), '');
  }
  lines.push('## What each target needed', '', changesSection(results));
  lines.push('## Build time and memory', '');
  for (const fixture of results.settings.fixtures) {
    lines.push(`### Fixture \`${fixture}\``, '', timingSection(results, summary, fixture));
  }
  const methods = new Map<string, string>();
  for (const entry of summary.timings) {
    if (entry.splitMethod !== null) {
      methods.set(titleOf(results, entry.target), entry.splitMethod);
    }
  }
  lines.push('How the framework build and the adapter work were told apart:', '');
  for (const [target, method] of methods) {
    lines.push(`- **${target}** — ${method}`);
  }
  lines.push('', '## What each build would put on a host', '');
  for (const fixture of results.settings.fixtures) {
    lines.push(`### Fixture \`${fixture}\``, '', artifactSection(results, summary, fixture), '');
  }
  lines.push('## Runs that did not count', '', failureSection(results), '');
  return lines.join('\n');
}

export async function writeReport(directory: string): Promise<void> {
  const source = path.join(directory, 'results.json');
  const results = JSON.parse(await readFile(source, 'utf8')) as Results;
  const summary = summarise(results, 'results.json');
  await writeFile(path.join(directory, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  await writeFile(path.join(directory, 'summary.md'), renderMarkdown(results, summary));
}

if (import.meta.main) {
  const [directory] = process.argv.slice(2);
  if (directory === undefined) {
    process.stderr.write('usage: node src/report.ts <results-directory>\n');
    process.exit(2);
  }
  await writeReport(path.resolve(directory));
  process.stdout.write(`wrote ${directory}/summary.json and summary.md\n`);
}
