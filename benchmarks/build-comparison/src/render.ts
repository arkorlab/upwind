/**
 * Writes a summary as Markdown, in the language of the `ReportText` it is given.
 *
 * Every number comes from `summary.json` and every word from `report-text.ts`; nothing here
 * decides either.
 */
import type { Spread } from './lib/stats.ts';
import { FEATURES, type FixtureName } from './probes/index.ts';
import type { ReportText } from './report-text.ts';
import type { ArtifactSummary, Summary } from './report.ts';
import { type Results, uncountedRuns } from './results.ts';
import type { TargetName } from './targets/types.ts';

const KIB = 1024;
const MIB = KIB * KIB;
const MS_PER_S = 1000;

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

/** What a target was installed as: once, or by fixture where they were not prepared from the same. */
function installedAs(results: Results, target: TargetName, text: ReportText): string {
  const described = results.apps
    .filter((app) => app.target === target && results.settings.fixtures.includes(app.fixture))
    .map((app) => {
      const versions = Object.entries(app.versions)
        .map(([name, version]) => `\`${name}@${version ?? 'missing'}\``)
        .join(', ');
      const source = app.source === undefined ? '' : ` — ${text.packedSource(app.source)}`;
      return { fixture: app.fixture, installed: `${versions}${source}` };
    });
  return new Set(described.map(({ installed }) => installed)).size > 1
    ? described.map(({ fixture, installed }) => `\`${fixture}\`: ${installed}`).join('; ')
    : (described[0]?.installed ?? '');
}

function versionsSection(results: Results, text: ReportText): string {
  const rows = results.targets.map((target) => {
    return [
      target.title,
      installedAs(results, target.name, text),
      text.prose(target.bundler),
      target.buildCommands.map((step) => `\`${step.command}\``).join(text.then),
      text.prose(target.localServer),
    ];
  });
  return table(text.versionColumns, rows);
}

function featureSection(
  results: Results,
  summary: Summary,
  fixture: FixtureName,
  text: ReportText,
): string {
  // A historical result combined arrival and cache age. Never relabel it as either new probe.
  const legacy =
    fixture === 'cache-components' &&
    summary.features.some((run) => run.features['static-shell-first'] !== undefined);
  const names = [
    ...(legacy
      ? ['static-shell-first', 'streaming', 'cache-components', 'tag-revalidation']
      : FEATURES[fixture]),
    ...(results.settings.routes ? ['routes-' + results.settings.routes.profile] : []),
    'assets',
    'source-edit',
    'hydration',
  ];
  const of = (target: TargetName) =>
    summary.features.find((entry) => entry.fixture === fixture && entry.target === target);
  const rows = names.map((feature) => [
    text.features[feature] ?? feature,
    ...results.settings.targets.map((target) => {
      const entry = of(target);
      const cell = entry?.features[feature];
      if (cell === undefined) {
        return entry === undefined ? '—' : text.notReached(entry.status);
      }
      if (cell.skipped !== null) {
        return text.notRun;
      }
      return cell.ok ? text.pass : text.fail;
    }),
  ]);
  const lines = [
    table(
      [text.featureColumn, ...results.settings.targets.map((target) => titleOf(results, target))],
      rows,
    ),
  ];
  const failures: string[] = [];
  for (const target of results.settings.targets) {
    const entry = of(target);
    if (entry === undefined) {
      continue;
    }
    if (Object.keys(entry.features).length === 0 && entry.status !== 'ok') {
      failures.push(text.failedWholly(titleOf(results, target), entry.status, entry.failure ?? ''));
    }
    for (const [feature, cell] of Object.entries(entry.features)) {
      if (!cell.ok) {
        failures.push(
          text.failedFeature(
            titleOf(results, target),
            text.features[feature] ?? feature,
            cell.firstFailure,
          ),
        );
      }
    }
  }
  if (failures.length > 0) {
    lines.push('', text.firstFailures, '', ...failures);
  }
  return lines.join('\n');
}

function changesSection(results: Results, text: ReportText): string {
  const lines: string[] = [];
  for (const target of results.targets) {
    lines.push(`### ${target.title}`, '', text.prose(target.summary), '');
    for (const fixture of results.settings.fixtures) {
      const files = target.overlay[fixture] ?? [];
      lines.push(
        files.length === 0
          ? text.noOverlay(fixture)
          : text.overlay(
              fixture,
              files.map((file) => `\`${file.path}\` (${text.overlayKinds[file.kind]})`).join(', '),
            ),
      );
    }
    lines.push('');
    if (target.changes.length > 0) {
      lines.push(
        table(
          text.changeColumns,
          target.changes.map((change) => [
            text.changeKinds[change.kind] ?? change.kind,
            change.fixture ?? text.bothFixtures,
            escapeCell(text.prose(change.what)),
            escapeCell(text.prose(change.why)),
          ]),
        ),
        '',
      );
    }
    if (target.gaps.length > 0) {
      lines.push(text.notSupported, '');
      for (const gap of target.gaps) {
        lines.push(
          `- \`${gap.fixture}\` — ${text.features[gap.feature] ?? gap.feature}: ${text.prose(gap.why)}`,
        );
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

function timingSection(
  results: Results,
  summary: Summary,
  fixture: FixtureName,
  text: ReportText,
): string {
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
      `#### ${text.scenarios[scenario]}`,
      '',
      table(
        text.timingColumns,
        rows.map((entry) => {
          const total = entry.totalMs?.median;
          const versus =
            baseline === undefined || total === undefined || entry.target === 'next'
              ? '—'
              : `${total >= baseline ? '+' : '−'}${seconds(Math.abs(total - baseline))} s (×${(total / baseline).toFixed(2)})`;
          return [
            titleOf(results, entry.target),
            formatMs(entry.frameworkMs),
            entry.adapterMs === null ? text.none : formatMs(entry.adapterMs),
            entry.otherMs === null ? text.notSeparable : formatMs(entry.otherMs),
            formatMs(entry.totalMs),
            versus,
            formatMemory(entry.peakTreeRssBytes),
            formatMemory(entry.maxProcessRssBytes),
            text.counted(entry.ok, entry.attempted),
          ];
        }),
      ),
      '',
    );
    const multiStep = rows.filter((entry) => entry.steps.length > 1);
    if (multiStep.length > 0) {
      lines.push(
        text.multiStep,
        '',
        table(
          text.stepColumns,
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

function artifactRow(results: Results, entry: ArtifactSummary, text: ReportText): string[] {
  return [
    titleOf(results, entry.target),
    entry.workerBytes === null
      ? text.noWorker
      : text.inFiles(formatBytes(entry.workerBytes), entry.workerFiles?.median ?? '?'),
    formatBytes(entry.workerJsBytes),
    formatBytes(entry.workerGzipBytes),
    text.inFiles(formatBytes(entry.assetsBytes), entry.assetsFiles?.median ?? '?'),
    formatBytes(entry.assetsGzipBytes),
    entry.largestFile === null
      ? '—'
      : `${bytes(entry.largestFile.bytes)} \`${escapeCell(entry.largestFile.label)}\` (${text.groups[entry.largestFile.group === 'worker' ? 'worker' : 'assets']})`,
    String(entry.runs),
  ];
}

function artifactSection(
  results: Results,
  summary: Summary,
  fixture: FixtureName,
  text: ReportText,
): string {
  const rows = summary.artifacts.filter((entry) => entry.fixture === fixture);
  const counted = rows.filter((entry) => entry.counted);
  const uncounted = rows.filter((entry) => !entry.counted);
  const lines = [
    table(
      text.artifactColumns,
      counted.map((entry) => artifactRow(results, entry, text)),
    ),
  ];
  if (uncounted.length > 0) {
    lines.push(
      '',
      text.referenceOnly,
      '',
      table(
        text.artifactColumns,
        uncounted.map((entry) => artifactRow(results, entry, text)),
      ),
    );
  }
  const notes: string[] = [];
  for (const entry of rows) {
    const title = titleOf(results, entry.target);
    for (const note of entry.notes) {
      notes.push(`- **${title}** — ${text.prose(note)}`);
    }
    if (entry.workerParts.length > 1) {
      for (const part of entry.workerParts) {
        notes.push(
          `- **${title}** — ${text.partNote({
            label: text.prose(part.label),
            bytes: bytes(part.bytes),
            files: part.files,
            jsBytes: bytes(part.jsBytes),
            gzipBytes: bytes(part.gzipBytes),
          })}`,
        );
      }
    }
    for (const group of entry.reference) {
      notes.push(
        `- **${title}** — ${text.referenceNote({
          label: text.prose(group.label),
          bytes: bytes(group.bytes),
          files: group.files,
          gzipBytes: bytes(group.gzipBytes),
        })}`,
      );
    }
  }
  if (notes.length > 0) {
    lines.push('', ...notes);
  }
  return lines.join('\n');
}

function failureSection(results: Results, text: ReportText): string {
  const lines: string[] = [];
  if (results.excluded.length > 0) {
    lines.push(results.settings.includeMismatched ? text.excludedButTimed : text.excluded, '');
    for (const entry of results.excluded) {
      lines.push(text.excludedEntry(entry.fixture, titleOf(results, entry.target), entry.reason));
    }
    lines.push('');
  }
  const failed = uncountedRuns(results);
  if (failed.length === 0) {
    lines.push(results.runs.length === 0 ? text.noneTimed : text.allPassed(results.runs.length));
  } else {
    lines.push(
      text.someFailed(failed.length, results.runs.length),
      '',
      table(
        text.failureColumns,
        failed.map(({ run, status, failure }) => [`\`${run.id}\``, status, escapeCell(failure)]),
      ),
    );
  }
  return lines.join('\n');
}

export function renderMarkdown(results: Results, summary: Summary, text: ReportText): string {
  const { environment } = results;
  const lines = [
    text.title,
    ...(results.settings.routes
      ? [`core + ${results.settings.routes.count} × ${results.settings.routes.profile}`]
      : []),
    '',
    text.generated(summary.source),
    '',
    text.measured(results.startedAt, results.finishedAt),
    text.machine(environment, (environment.totalMemoryBytes / (KIB * MIB)).toFixed(1)),
    text.toolchain(environment),
    text.harness(environment),
    text.rounds(results.settings.rounds, text.prose(results.settings.order)),
    text.units,
    '',
    text.builtHeading,
    '',
    versionsSection(results, text),
    '',
    text.worksHeading,
    '',
    text.worksIntro,
    '',
  ];
  for (const fixture of results.settings.fixtures) {
    lines.push(
      text.fixtureHeading(fixture),
      '',
      featureSection(results, summary, fixture, text),
      '',
    );
  }
  lines.push(text.neededHeading, '', changesSection(results, text));
  lines.push(text.timingHeading, '');
  for (const fixture of results.settings.fixtures) {
    lines.push(text.fixtureHeading(fixture), '', timingSection(results, summary, fixture, text));
  }
  const methods = new Map<string, string>();
  for (const entry of summary.timings) {
    if (entry.splitMethod !== null) {
      methods.set(titleOf(results, entry.target), entry.splitMethod);
    }
  }
  lines.push(text.splitIntro, '');
  for (const [target, method] of methods) {
    lines.push(`- **${target}** — ${text.prose(method)}`);
  }
  lines.push('', text.artifactHeading, '');
  for (const fixture of results.settings.fixtures) {
    lines.push(
      text.fixtureHeading(fixture),
      '',
      artifactSection(results, summary, fixture, text),
      '',
    );
  }
  lines.push(text.notCountedHeading, '', failureSection(results, text), '');
  return lines.join('\n');
}
