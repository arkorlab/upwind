import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

/**
 * Writes FINDINGS.md from root-causes.json: every cause, and nothing that is not in that file.
 *
 *   node findings.ts --causes ../results/root-causes.json --output ../FINDINGS.md
 */
const { values } = parseArgs({
  options: { causes: { type: 'string' }, output: { type: 'string' } },
});
if (values.causes === undefined || values.output === undefined) {
  throw new Error('findings: --causes and --output are required');
}

interface Cause {
  readonly id: string;
  readonly adapter: string;
  readonly classification: string;
  readonly execution_phase: string;
  readonly title: string;
  /** `shown`, `inferred`, `not found`, or `several, not told apart` (METHODOLOGY.md). */
  readonly cause: string;
  readonly expected?: string;
  readonly actual?: string;
  readonly original_error?: string;
  readonly root_cause?: string;
  readonly evidence?: string | readonly string[];
  readonly source_refs?: string | readonly string[];
  readonly reproduction?: string | readonly string[];
  readonly remediation?: string;
  readonly result_after_remediation?: string;
  readonly uncertainty?: string;
  readonly affected_suites: Readonly<Record<string, number>>;
  readonly failed_in_the_original_run: number;
  readonly failed_in_the_corrected_run: number;
  readonly failed_in_the_corrected_run_and_comparable: number;
}

const causes = JSON.parse(readFileSync(values.causes, 'utf8')) as readonly Cause[];

const NAMES: Readonly<Record<string, string>> = {
  upwind: 'Upwind',
  opennext: 'OpenNext',
  vinext: 'vinext',
};
const SUITES_SHOWN = 5;
/** Longer than this, an error is a stack trace: the run's log has the whole of it. */
const ERROR_SHOWN = 300;

/** Table cells and list items are one line, and a suite's own output must not become markup. */
const oneLine = (text: string): string => text.replaceAll(/\s+/gu, ' ').trim();
const cell = (text: string): string => oneLine(text).replaceAll('|', String.raw`\|`);
const list = (value: string | readonly string[] | undefined): readonly string[] =>
  value === undefined ? [] : typeof value === 'string' ? [value] : value;
const asCode = (text: string): string => {
  const shown = oneLine(text).slice(0, ERROR_SHOWN);
  return shown.includes('`') ? `\`\` ${shown} \`\`` : `\`${shown}\``;
};

function section(cause: Cause): string {
  const suites = Object.entries(cause.affected_suites);
  const shown = suites
    .slice(0, SUITES_SHOWN)
    .map(([suite, cases]) => `\`${suite.replace(/^test\//u, '')}\` (${String(cases)})`);
  if (suites.length > SUITES_SHOWN) {
    shown.push(`${String(suites.length - SUITES_SHOWN)} more`);
  }
  const lines: (readonly [string, string | undefined])[] = [
    ['Suites', shown.join(', ')],
    ['Expected', cause.expected],
    ['Actual', cause.actual],
    ['Error', cause.original_error === undefined ? undefined : asCode(cause.original_error)],
    ['Root cause', cause.root_cause],
    ['Evidence', list(cause.evidence).join('; ')],
    ['Sources', list(cause.source_refs).join('; ')],
    [
      'Reproduce',
      list(cause.reproduction)
        .map((step) => asCode(step))
        .join('; '),
    ],
    ['Remedy', cause.remediation],
    ['After it', cause.result_after_remediation],
    ['What remains uncertain', cause.uncertainty],
  ];
  return [
    `### ${cause.id}`,
    '',
    `**${oneLine(cause.title)}**`,
    '',
    `${cause.classification} · fails at: ${cause.execution_phase} · cause: ${cause.cause} · ` +
      `failed cases: ${String(cause.failed_in_the_original_run)} published, ` +
      `${String(cause.failed_in_the_corrected_run)} corrected, ` +
      `${String(cause.failed_in_the_corrected_run_and_comparable)} of them comparable`,
    '',
    ...lines
      .filter(([, text]) => text !== undefined && text !== '')
      .map(([label, text]) => `- **${label}:** ${oneLine(text as string)}`),
  ].join('\n');
}

const parts = [
  '# Findings: every cause of every failure',
  '',
  'Written by `scripts/findings.ts` from [`results/root-causes.json`](results/root-causes.json), which also',
  'lists the cases of each. Do not edit it by hand. What the classes mean is in',
  '[`METHODOLOGY.md`](METHODOLOGY.md). "Published" counts the original runs and "corrected" the run of',
  'the corrected harness; the two are never added up. A case in brackets after a suite failed there in',
  'either run.',
];
for (const adapter of ['opennext', 'vinext', 'upwind']) {
  const own = causes
    .filter((cause) => cause.adapter === adapter)
    .toSorted(
      (a, b) =>
        b.failed_in_the_corrected_run_and_comparable -
          a.failed_in_the_corrected_run_and_comparable ||
        b.failed_in_the_original_run - a.failed_in_the_original_run,
    );
  parts.push(
    '',
    `## ${NAMES[adapter] ?? adapter}`,
    '',
    '| Cause | Classification | Published | Corrected | Comparable | Cause is | What |',
    '| --- | --- | --: | --: | --: | --- | --- |',
    ...own.map(
      (cause) =>
        `| [${cause.id}](#${cause.id.toLowerCase()}) | ${cause.classification} | ` +
        `${String(cause.failed_in_the_original_run)} | ${String(cause.failed_in_the_corrected_run)} | ` +
        `${String(cause.failed_in_the_corrected_run_and_comparable)} | ${cause.cause} | ` +
        `${cell(cause.title)} |`,
    ),
    '',
    ...own.flatMap((cause) => [section(cause), '']),
  );
}
writeFileSync(values.output, `${parts.join('\n').trimEnd()}\n`);
