import Link from 'next/link';
import type { ReactNode } from 'react';

import { cx } from '@/components/docs/cx.ts';
import { Icon } from '@/components/docs/icon.tsx';
import { Prose } from '@/components/prose.tsx';
import type { CheckCopy } from '@/content/check.ts';
import EXAMPLES from '@/content/example-reports.json';
import { REPORT_COPY, type ReportCopy } from '@/content/report.ts';
import type { Locale } from '@/i18n/locales.ts';
import type { ExampleName } from '@/lib/analytics/events.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { type Finding, type ReportView, viewReport } from '@/lib/example-report.ts';

import { type ExampleReportContent, ReportDetail } from './example-report.tsx';

import styles from './example-report.module.css';

/** The one that went well first: it shows what a reader gets for trying. */
const ORDER = ['success', 'failure', 'stopped'] as const satisfies readonly ExampleName[];

const HEADING = 'text-[1.375rem]/[1.25] font-[650] tracking-[-0.02em]';
const PARAGRAPH = 'max-w-[38em] text-ui-title text-pretty text-muted';

function Summary({
  view,
  copy,
}: {
  readonly view: ReportView;
  readonly copy: ReportCopy;
}): ReactNode {
  const meaning = copy.meaning[view.outcome];
  return (
    <>
      <p className={styles['outcome']}>{copy.outcome[view.outcome]}</p>
      {meaning === undefined ? null : (
        <p className="mt-3 text-ui-title font-medium text-pretty">{meaning}</p>
      )}
      <p className="mt-3 text-ui-title text-pretty text-on-field-muted">
        <span className="block" translate="no">
          Next.js {view.nextVersion} · npm
        </span>{' '}
        {view.unchanged ? <span className="block">{copy.unchanged}</span> : null}{' '}
        <span className="block">{copy.notDeployed}</span>
      </p>
    </>
  );
}

function said(finding: Finding, copy: ReportCopy): string {
  if (finding.kind === 'page') {
    return copy.page.replace('{path}', finding.path).replace('{status}', String(finding.status));
  }
  const [well, not] = copy.step[finding.kind];
  return (finding.ok ? well : not)
    .replace('{passed}', String(finding.passed))
    .replace('{judged}', String(finding.judged));
}

function Findings({
  view,
  copy,
}: {
  readonly view: ReportView;
  readonly copy: ReportCopy;
}): ReactNode {
  if (view.findings.length === 0) {
    return <p className={cx(PARAGRAPH, 'mt-3')}>{copy.nothingRan}</p>;
  }
  return (
    <ul className="mt-4 grid gap-y-3">
      {view.findings.map((finding) => (
        <li
          key={finding.kind}
          className="grid grid-cols-[1.75rem_1fr] text-ui-title [word-break:auto-phrase]"
        >
          <Icon name={finding.ok ? 'check' : 'x'} className="mt-1 size-4.5" />
          <div>
            <span className="sr-only">{finding.ok ? copy.passed : copy.failed}: </span>
            <span className="font-semibold">{said(finding, copy)}</span>
            {finding.kind === 'page' ? null : (
              <span className="block text-ui-body text-muted">
                {finding.kind === 'check' ? (
                  copy.checkNote
                ) : (
                  <code className="font-mono tracking-normal">{finding.command}</code>
                )}
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One line of a change. Its sign says what happens to it, and its weight says it again. */
function DiffLine({ line }: { readonly line: string }): ReactNode {
  const context = !line.startsWith('+') && !line.startsWith('-');
  return (
    <span
      className={cx(
        styles['line'],
        line.startsWith('+') && 'font-semibold',
        context && 'text-muted',
      )}
    >
      {line === '' ? ' ' : line}
    </span>
  );
}

function Changes({
  view,
  copy,
}: {
  readonly view: ReportView;
  readonly copy: ReportCopy;
}): ReactNode {
  return (
    <ReportDetail example={view.name} detail="changes" label={copy.showChanges}>
      <p className={cx(PARAGRAPH, 'mt-1')}>
        <Prose>{copy.changesNote}</Prose>
      </p>
      <div className="mt-4 mb-4 grid gap-5">
        {view.changes.map(({ file, diff }) => (
          <figure key={file}>
            <figcaption className="mb-2 text-ui-body text-pretty text-muted">
              <span
                translate="no"
                className="block font-mono font-semibold tracking-normal text-fg"
              >
                {file}
              </span>
              <Prose>{copy.file[file]}</Prose>
            </figcaption>
            <pre translate="no" className={styles['diff']}>
              {diff.map((line, index) => (
                // eslint-disable-next-line react/no-array-index-key -- the lines of one fixed text
                <DiffLine key={index} line={line} />
              ))}
            </pre>
          </figure>
        ))}
      </div>
    </ReportDetail>
  );
}

function Details({
  view,
  copy,
  tryReference,
}: {
  readonly view: ReportView;
  readonly copy: ReportCopy;
  readonly tryReference: string;
}): ReactNode {
  const { outcome, reason } = view;
  return (
    <>
      <h3 className={HEADING}>{copy.results}</h3>
      <Findings view={view} copy={copy} />
      {outcome === 'works' || reason === undefined ? null : (
        <>
          <h3 className={cx(HEADING, 'mt-9')}>{copy.why[outcome]}</h3>
          <p className="mt-3 max-w-[38em] text-ui-title text-pretty">
            <Prose>{copy.reason[reason]}</Prose>
          </p>
        </>
      )}
      {view.manual.length === 0 ? null : (
        <>
          <h3 className={cx(HEADING, 'mt-9')}>{copy.manual}</h3>
          <ol className="mt-3 grid gap-y-2.5 text-ui-title">
            {view.manual.map((step, index) => (
              <li key={step} className="grid grid-cols-[1.75rem_1fr]">
                <span aria-hidden="true" className="font-semibold">
                  {index + 1}
                </span>
                <span className="text-pretty">
                  <Prose>{copy.manualStep[step]}</Prose>
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
      <div className="mt-8">
        <ReportDetail example={view.name} detail="unverified" label={copy.showUnverified}>
          <ul className="mt-1 mb-4 grid max-w-[38em] list-disc gap-y-2 pl-5 text-ui-title text-pretty text-muted">
            {[...view.unverified.map((kind) => copy.unverified[kind]), ...copy.limits].map(
              (line) => (
                <li key={line}>
                  <Prose>{line}</Prose>
                </li>
              ),
            )}
          </ul>
          <Link
            href={tryReference}
            className="mb-3 inline-block text-ui-title font-medium underline underline-offset-4 hover:no-underline"
          >
            <Prose>{copy.limitsLink}</Prose>
          </Link>
        </ReportDetail>
        {view.changes.length === 0 ? null : <Changes view={view} copy={copy} />}
        <ReportDetail example={view.name} detail="cli_output" label={copy.showOutput}>
          <p className="mt-1 mb-2 max-w-[38em] text-ui-body text-pretty text-muted">
            <Prose>
              {copy.outputNote
                .replace('{version}', EXAMPLES.upwind)
                .replace('{node}', EXAMPLES.node)}
            </Prose>
          </p>
          <pre translate="no" tabIndex={0} className={styles['output']}>
            {view.output}
          </pre>
        </ReportDetail>
      </div>
    </>
  );
}

/** The example results in one language, for the panel that opens them. */
export function exampleReportContent(locale: Locale, check: CheckCopy): ExampleReportContent {
  const copy = REPORT_COPY[locale];
  return {
    examples: ORDER.map((name) => {
      const { next, report } = EXAMPLES.runs[name];
      const view = viewReport(name, next, report);
      return {
        name,
        label: copy.examples[name],
        summary: <Summary view={view} copy={copy} />,
        body: (
          <Details
            view={view}
            copy={copy}
            tryReference={`${docsHref(locale, 'reference/cli')}#upwind-try`}
          />
        ),
      };
    }),
    labels: {
      open: copy.open,
      title: copy.title,
      close: copy.close,
      choose: copy.choose,
      source: copy.source.replace('{version}', EXAMPLES.upwind),
      copy: copy.copy,
      done: check.done,
      note: copy.copyNote,
      copied: check.copied,
      refused: check.refused,
      show: check.show,
      useCli: check.useCli,
    },
  };
}
