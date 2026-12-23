/**
 * Turns `results.json` into `summary.json`, `summary.md` and `summary.ja.md`.
 *
 *   node src/report.ts <results-directory>
 *
 * Nothing here measures anything. It counts the runs that passed every stage, takes the median and
 * the range of each measurement over those alone, and writes the tables — once in English and once
 * in Japanese, from the same numbers. A run that failed is listed by name with the stage it failed
 * at; it contributes to no number.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { GroupSize } from './lib/artifacts.ts';
import { type Spread, spreadOf } from './lib/stats.ts';
import type { FixtureName } from './probes/index.ts';
import { renderMarkdown } from './render.ts';
import { REPORT_TEXTS } from './report-text.ts';
import type { Results } from './results.ts';
import type { RunRecord, Scenario } from './run-case.ts';
import type { TargetName } from './targets/types.ts';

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
      // Timed all the same where that was asked for, and never counted: a timed run is not held to
      // everything the preflight is, so one may pass where the application did not.
      const isExcluded = results.excluded.some(
        (entry) => entry.fixture === fixture && entry.target === target,
      );
      for (const scenario of results.settings.scenarios) {
        const attempted = ofApp.filter((run) => run.scenario === scenario);
        if (attempted.length === 0) {
          continue;
        }
        const ok = isExcluded ? [] : okRuns(attempted);
        timings.push({
          fixture,
          scenario,
          target,
          attempted: attempted.length,
          ok: ok.length,
          failures: attempted
            .filter((run) => !ok.includes(run))
            .map((run) => ({
              id: run.id,
              status: run.status,
              failure: run.failure ?? 'the application did not pass the preflight',
            })),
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
      const counted = !isExcluded && passed.length > 0;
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

export async function writeReport(directory: string): Promise<void> {
  const source = path.join(directory, 'results.json');
  const results = JSON.parse(await readFile(source, 'utf8')) as Results;
  const summary = summarise(results, 'results.json');
  await writeFile(path.join(directory, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  for (const text of REPORT_TEXTS) {
    await writeFile(path.join(directory, text.fileName), renderMarkdown(results, summary, text));
    if (text.untranslated.size > 0) {
      process.stderr.write(
        `${text.fileName}: ${text.untranslated.size} strings have no translation and are printed in English; add them to src/report-prose.ja.ts:\n${[...text.untranslated].map((line) => `  ${JSON.stringify(line)}`).join('\n')}\n`,
      );
    }
  }
}

if (import.meta.main) {
  const [directory] = process.argv.slice(2);
  if (directory === undefined) {
    process.stderr.write('usage: node src/report.ts <results-directory>\n');
    process.exit(2);
  }
  await writeReport(path.resolve(directory));
  process.stdout.write(`wrote ${directory}/summary.json, summary.md and summary.ja.md\n`);
}
