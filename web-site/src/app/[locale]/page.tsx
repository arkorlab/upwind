import type { Metadata } from 'next';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';

import { pageField, stepCentre } from '@/brand/upwind/boundary.ts';
import greatWave from '@/brand/upwind/prints/great-wave.webp';
import { FaqToggles } from '@/components/analytics/faq-toggles.tsx';
import { LandingSectionViews } from '@/components/analytics/landing-section-views.tsx';
import { PrintSand } from '@/components/brand/print.tsx';
import { Crest, HeroField, PageDust, Ripples } from '@/components/brand/sand.tsx';
import { CheckPanel } from '@/components/check-panel.tsx';
import { buttonClasses } from '@/components/docs/button.ts';
import { cx } from '@/components/docs/cx.ts';
import { GitHubMark, Icon } from '@/components/docs/icon.tsx';
import { JsonLd } from '@/components/json-ld.tsx';
import { Command } from '@/components/landing/command.tsx';
import { exampleReportContent } from '@/components/landing/example-report-content.tsx';
import { GoalPicker } from '@/components/landing/goal-picker.tsx';
import { isMarkedLanguage, LanguageMark } from '@/components/landing/language-mark.tsx';
import oddphin from '@/components/landing/oddphin.webp';
import { Phrases, Prose } from '@/components/prose.tsx';
import { SiteFooter } from '@/components/site-footer.tsx';
import { SiteHeader } from '@/components/site-header.tsx';
import { CHECK_COPY, INSPECT_COMMAND } from '@/content/check.ts';
import type { Copy } from '@/content/copy.ts';
import { dictionary } from '@/content/dictionary.ts';
import { type Answer, ANSWERS, FAQ_COPY, LANDING_ANSWERS } from '@/content/faq.ts';
import type { Locale } from '@/i18n/locales.ts';
import { frameLocale, resolveLocale } from '@/i18n/resolve-locale.ts';
import { AGENT_GOALS, type AgentGoal, type LandingSection } from '@/lib/analytics/events.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import {
  COMMANDS,
  GOAL_GUIDES,
  PROOF_PASSED,
  PROOF_REPORT,
  PROOF_ROWS,
  PROOF_SUBJECT,
  PROOF_TOOLS,
  REASONS,
  SERVED_GROUPS,
} from '@/lib/landing.ts';
import { buildPageMetadata } from '@/lib/metadata.ts';
import {
  CONTRIBUTING_URL,
  CREATE_COMMAND,
  ISSUES_URL,
  LICENSE_APACHE_URL,
  LICENSE_MIT_URL,
  PRODUCT_HUNT_BADGE_ALT,
  PRODUCT_HUNT_BADGE_URL,
  DAILY_RUNS_URL,
  PRODUCT_HUNT_URL,
  REPOSITORY_URL,
  SUPPORTED_NEXT_RANGE,
} from '@/lib/site.ts';
import { landingStructuredData } from '@/lib/structured-data.ts';

import styles from '@/components/landing/landing.module.css';

/**
 * The landing page, in one of two languages, rendered from the dictionary it is handed.
 *
 * The first screen says what Upwind is, where it runs and what the reader keeps, and has one filled
 * button, which copies the prompt that tries it on a copy of their app. Under it is why: the reasons, what was
 * measured beside the other tools, and the prompts for an agent. On plain paper after that is what a
 * reader looks up. Every list is a list of links into the documentation (`lib/landing.ts`), and the
 * page holds no facts of its own: the words come from `content/`, the names and links from `lib/`.
 *
 * A link here is told from text by its weight and its arrow, and underlined when pointed at: a page
 * of underlines and rules is read slower than one that is set in space.
 */

const LINK = 'inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline';

/** The goal the page opens on: the trial, which builds a copy and leaves the app as it is. */
const FIRST_GOAL = AGENT_GOALS[0];

function Arrow(): ReactNode {
  return <Icon name="arrow-right" className="size-4" />;
}

function Hero({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  return (
    <section data-track-section="hero" data-track-placement="hero" className={styles['hero']}>
      <h1 className={styles['headline']}>
        {copy.hero.title.map((line, index) => (
          <span key={line} className="block">
            {/* The space is for whoever hears the lines as one sentence. */}
            {index === 0 ? '' : ' '}
            {line}
          </span>
        ))}
      </h1>
      <div className={cx(styles['intro'], 'on-field max-wide:mt-5')}>
        <p className={styles['body']}>
          {copy.hero.body.map((line, index) => (
            <span key={line} className="block text-balance [&_code]:whitespace-nowrap">
              {index === 0 ? '' : ' '}
              <Prose>{line}</Prose>
            </span>
          ))}
        </p>
        {/* The one button, before any picture on a phone; what it copies opens under it. */}
        <CheckPanel
          prompt={copy.agent.goals[FIRST_GOAL].prompt}
          copy={CHECK_COPY[locale]}
          tone="field"
          surface="landing"
          folded
          example={exampleReportContent(locale, CHECK_COPY[locale])}
          cliGuide={`${docsHref(locale, 'reference/cli')}#upwind-try`}
          className="mt-6 wide:mt-[1.8cqw]"
        />
        {/* What stands behind the page's claims, away from the controls. It is Upwind that is tested. */}
        <div className={cx(styles['evidence'], 'on-field text-ui-body')}>
          <Link
            href={`${docsHref(locale, PROOF_REPORT)}#nextjss-own-tests`}
            className="inline-block font-medium text-balance underline-offset-4 hover:underline"
          >
            <Phrases>{copy.hero.badge.replace('{passed}', PROOF_PASSED)}</Phrases>{' '}
            <Icon name="arrow-right" className="inline size-4 align-[-0.15em]" />
          </Link>
        </div>
      </div>
    </section>
  );
}

/**
 * What stands along the boundary, in order. The first stands on paper and they alternate from
 * there; the field, the sand and the places all follow from this list, so a step is added or moved
 * here.
 */
const STEPS = ['why', 'proof', 'agents'] as const satisfies readonly LandingSection[];
type StepName = (typeof STEPS)[number];

const TURNS = Math.ceil(STEPS.length / 2);
const FIELD = pageField(TURNS);

function Why({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  return (
    <>
      <dl className="grid gap-y-7 wide:gap-y-[2cqw]">
        {REASONS.map((reason) => (
          <div key={reason.id}>
            <dt className={styles['term']}>
              <Link
                href={`${docsHref(locale, reason.slug)}${'hash' in reason ? `#${reason.hash}` : ''}`}
                className="underline-offset-4 hover:underline"
              >
                <Phrases>{copy.why.items[reason.id].term}</Phrases>
              </Link>
            </dt>
            <dd className={cx(styles['body'], 'mt-1 text-muted [&_code]:whitespace-nowrap')}>
              <Prose>{copy.why.items[reason.id].description}</Prose>
            </dd>
          </div>
        ))}
      </dl>
      <p className={cx(styles['body'], 'mt-8 flex flex-wrap gap-x-8 gap-y-3 wide:mt-[2.4cqw]')}>
        <Link href={docsHref(locale, 'resources/comparison')} className={LINK}>
          {copy.why.compare}
          <Arrow />
        </Link>
        <Link href={docsHref(locale, 'get-started/from-opennext')} className={LINK}>
          {copy.why.fromOpennext}
          <Arrow />
        </Link>
      </p>
    </>
  );
}

function Proof({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  const { proof } = copy;
  const report = docsHref(locale, PROOF_REPORT);
  return (
    <>
      <p className={cx(styles['body'], 'mb-6 wide:mb-[1.8cqw]')}>
        <Prose>{proof.body}</Prose>
      </p>
      <div className={styles['resultsBox']}>
        <table className={styles['results']}>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">{proof.measure}</span>
              </th>
              {PROOF_TOOLS.map((tool) => (
                <th key={tool} scope="col" translate="no">
                  {tool}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PROOF_ROWS.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <Link
                    href={`${report}#${row.hash}`}
                    className="underline-offset-4 hover:underline"
                  >
                    <Phrases>{proof.rows[row.id]}</Phrases>
                  </Link>
                </th>
                {row.figures.map((figure, index) => (
                  <td key={PROOF_TOOLS[index]}>
                    {row.id === 'build' ? proof.seconds.replace('{n}', figure) : figure}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul translate="no" className={styles['note']}>
        <li>{PROOF_SUBJECT.versions}</li>
        <li>{PROOF_SUBJECT.dates}</li>
      </ul>
      <p className="mt-5 text-ui-title">
        <Link href={`${report}#what-we-measured`} className={LINK}>
          {proof.report}
          <Arrow />
        </Link>
      </p>
      {/* What is run every day, beside what was measured once: the dated table alone would age. */}
      <h3 className={cx(styles['term'], 'mt-10 wide:mt-[3cqw]')}>
        <Phrases>{proof.daily.title}</Phrases>
      </h3>
      <p className={cx(styles['body'], 'mt-1 text-on-field-muted')}>
        <Prose>{proof.daily.body}</Prose>
      </p>
      <p className="mt-4 text-ui-title">
        <a href={DAILY_RUNS_URL} className={LINK}>
          {proof.daily.runs}
          <Arrow />
        </a>
      </p>
    </>
  );
}

function Agents({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  const guides = Object.fromEntries(
    AGENT_GOALS.map((goal) => [goal, docsHref(locale, GOAL_GUIDES[goal])]),
  ) as Record<AgentGoal, string>;
  return (
    <GoalPicker
      goals={copy.agent.goals}
      guides={guides}
      allAgents={docsHref(locale, 'get-started/agents')}
      labels={{
        choose: copy.agent.choose,
        copy: copy.agent.copyPrompt,
        done: copy.agent.promptCopied,
        copied: copy.agent.copied,
        copiedNewApp: copy.agent.copiedNewApp,
        failed: copy.agent.copyFailed,
        note: CHECK_COPY[locale].note,
        show: copy.agent.showPrompt,
        guide: copy.agent.guide,
        allAgents: copy.agent.allAgents,
      }}
    />
  );
}

function stepTitle(name: StepName, copy: Copy): string {
  return {
    why: copy.why.title,
    proof: copy.proof.title.replace('{passed}', PROOF_PASSED),
    agents: copy.agent.title,
  }[name];
}

function RouteStep({
  index,
  locale,
  copy,
}: {
  readonly index: number;
  readonly locale: Locale;
  readonly copy: Copy;
}): ReactNode {
  const name = STEPS[index];
  if (name === undefined) {
    return null;
  }
  const onField = index % 2 === 1;
  return (
    <>
      {index === 0 ? null : (
        <div className={cx(styles['crest'], onField && 'bg-field')}>
          <Crest from={onField ? 'bg' : 'field'} seed={index} />
        </div>
      )}
      <section
        id={name}
        aria-labelledby={`${name}-title`}
        data-track-section={name}
        data-track-placement={name}
        className={cx(styles['step'], onField && `on-field ${styles['onField']}`)}
        style={{ '--at': stepCentre(index) } as CSSProperties}
      >
        <h2 id={`${name}-title`} className={cx(styles['title'], 'mb-6 wide:mb-[2.2cqw]')}>
          <Phrases>{stepTitle(name, copy)}</Phrases>
        </h2>
        {
          {
            why: <Why locale={locale} copy={copy} />,
            proof: <Proof locale={locale} copy={copy} />,
            agents: <Agents locale={locale} copy={copy} />,
          }[name]
        }
      </section>
    </>
  );
}

function Route({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  return (
    <div className={styles['route']} style={{ '--length': FIELD.height } as CSSProperties}>
      <svg
        viewBox={`0 0 ${FIELD.width} ${FIELD.height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        className={styles['field']}
      >
        <path d={FIELD.path} />
      </svg>
      <PageDust turns={TURNS} className={styles['dust']} />
      <Hero locale={locale} copy={copy} />
      <div aria-hidden="true" className={styles['art']}>
        <Ripples className="absolute inset-0 size-full" />
        <HeroField className={styles['crest']} />
      </div>
      {STEPS.map((name, index) => (
        <RouteStep key={name} index={index} locale={locale} copy={copy} />
      ))}
    </div>
  );
}

/** A section on plain paper: its title, and what a reader looks up under it. */
function Ledger({
  name,
  title,
  children,
}: {
  readonly name: LandingSection;
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section
      id={name}
      aria-labelledby={`${name}-title`}
      data-track-section={name}
      data-track-placement={name}
      className="scroll-mt-4 px-(--gutter) pt-24 wide:pt-40"
    >
      <h2 id={`${name}-title`} className={cx(styles['heading'], 'mb-8 wide:mb-12')}>
        <Phrases>{title}</Phrases>
      </h2>
      {children}
    </section>
  );
}

function Supported({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  const { supported } = copy;
  return (
    <Ledger name="supported" title={supported.title}>
      <Command
        command={INSPECT_COMMAND}
        goal="check_app"
        labels={{
          copy: copy.agent.copyCommand,
          copied: copy.agent.commandCopied,
          failed: copy.agent.commandFailed,
        }}
      />
      <p className={styles['note']}>
        <Prose>{supported.note}</Prose>
        <span className="mt-1 block">
          <Prose>{supported.telemetry}</Prose>
        </span>
      </p>
      {/* Three lists on the page's columns, each under a rule: names in rows, to be run down. */}
      <div className={cx(styles['columns'], 'mt-12 wide:mt-16')}>
        {SERVED_GROUPS.map((group) => (
          <div key={group.id} className={cx(group.id === 'next' && 'wide:col-span-2')}>
            <h3 className="mb-3 flex flex-wrap items-baseline gap-x-3 text-ui-body text-muted">
              {supported.groups[group.id]}
              {group.id === 'next' ? (
                <code className="font-mono tracking-normal">{SUPPORTED_NEXT_RANGE}</code>
              ) : null}
            </h3>
            <ul className={styles['served']}>
              {group.items.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`${docsHref(locale, item.slug)}${'hash' in item ? `#${item.hash}` : ''}`}
                    className="inline-flex items-center gap-2.5"
                  >
                    {isMarkedLanguage(item.id) ? <LanguageMark language={item.id} /> : null}
                    <Prose>{supported.items[item.id]}</Prose>
                    {item.id in supported.conditions ? (
                      <span className="text-ui-body font-normal tracking-normal text-muted">
                        {supported.conditions[item.id as keyof typeof supported.conditions]}
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-10 flex flex-wrap gap-x-8 gap-y-3 text-ui-title">
        <Link href={docsHref(locale, 'concepts/nextjs-support')} className={LINK}>
          {supported.more}
          <Arrow />
        </Link>
        <Link href={docsHref(locale, 'get-started/client-projects')} className={LINK}>
          {supported.clients}
          <Arrow />
        </Link>
      </p>
    </Ledger>
  );
}

function Commands({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  const reference = docsHref(locale, 'reference/cli');
  return (
    <Ledger name="commands" title={copy.commands.title}>
      <ol data-rows className={styles['columns']}>
        {COMMANDS.map((command) => (
          <li key={command}>
            <Link
              href={`${reference}#upwind-${command}`}
              className="group block h-full border border-frame p-5 transition-colors hover:bg-fg/5"
            >
              <code
                translate="no"
                className="font-mono text-[1.25rem] font-semibold tracking-normal underline-offset-4 group-hover:underline"
              >
                upwind {command}
              </code>
              <span className="mt-2 block text-reading-small text-pretty text-muted [&_code]:whitespace-nowrap">
                <Prose>{copy.commands.items[command]}</Prose>
              </span>
            </Link>
          </li>
        ))}
      </ol>
      <p className="mt-10 flex flex-wrap gap-x-8 gap-y-3 text-ui-title">
        <Link href={reference} className={LINK}>
          {copy.commands.reference}
          <Arrow />
        </Link>
        <Link href={docsHref(locale, 'deploy/hosting-providers')} className={LINK}>
          {copy.commands.hosts}
          <Arrow />
        </Link>
      </p>
    </Ledger>
  );
}

/**
 * The questions a reader has before trying it, each answered in a few lines and linked to the page
 * with the whole answer. Which questions, and in what order, is `LANDING_ANSWERS`.
 */
function Questions({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  const words = FAQ_COPY[locale];
  return (
    <Ledger name="faq" title={words.title}>
      <FaqToggles ids={LANDING_ANSWERS} />
      <div className="max-w-[52rem] border-b border-frame">
        {LANDING_ANSWERS.map((id) => {
          const { guide, text }: Answer = ANSWERS[id];
          const { question, answer, wait } = text[locale];
          const hash = guide.hash === undefined ? '' : `#${guide.hash}`;
          return (
            <details key={id} id={`faq-${id}`} className="group scroll-mt-20 border-t border-frame">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-6 py-5 text-[1.125rem]/[1.4] font-semibold [&::-webkit-details-marker]:hidden">
                <h3 className="text-balance">
                  <Phrases>{question}</Phrases>
                </h3>
                <Icon
                  name="chevron-down"
                  className="mt-1 size-5 shrink-0 transition-transform group-open:rotate-180"
                />
              </summary>
              <div className="pb-6 text-reading text-pretty">
                <p>
                  <Prose>{answer}</Prose>
                </p>
                {wait === undefined ? null : (
                  <p className="mt-3">
                    <Prose>{wait}</Prose>
                  </p>
                )}
                <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-ui-title">
                  <Link href={`${docsHref(locale, guide.slug)}${hash}`} className={LINK}>
                    {words.detail}
                    <Arrow />
                  </Link>
                  {wait === undefined ? null : (
                    <a href={REPOSITORY_URL} className={LINK}>
                      {copy.open.star}
                      <Arrow />
                    </a>
                  )}
                </p>
              </div>
            </details>
          );
        })}
      </div>
      <p className="mt-8 flex flex-wrap gap-x-8 gap-y-3 text-ui-title">
        <Link href={docsHref(locale, 'resources/faq')} className={LINK}>
          {words.all}
          <Arrow />
        </Link>
      </p>
    </Ledger>
  );
}

/**
 * The ask that matters most to the project, a star, with the mascot beside it: large, and cut by the
 * edge of the field below, so it is looking in from behind the page and not set down on it.
 */
function Open({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  const { licence } = copy.open;
  const secondary = cx(
    buttonClasses({ variant: 'secondary', size: 'md' }),
    '-ml-px h-auto! min-h-11 grow text-center whitespace-normal! @max-[38rem]:px-2',
  );
  return (
    <div className="relative overflow-hidden pb-[58cqw] sm:pb-24 wide:pb-32">
      <Ledger name="open" title={copy.open.title}>
        <div className="relative z-1 sm:max-w-[calc(50%-1.25rem)]">
          <p className="-mt-3 mb-8 max-w-[38rem] text-reading text-balance">
            <Prose>{copy.open.body}</Prose>
          </p>
          {/* The star and what else a visitor can do there, as one block with one left and right edge. */}
          <div className="@container w-full max-w-[38rem]">
            <a
              href={REPOSITORY_URL}
              className="flex min-h-16 items-center justify-center gap-2 border border-inverse-bg bg-inverse-bg px-2 text-center text-[1.25rem] font-semibold text-balance text-inverse-fg transition-colors hover:bg-bg hover:text-fg @min-[21rem]:gap-4 @min-[21rem]:px-6"
            >
              <GitHubMark className="size-7 shrink-0" />
              {copy.open.star}
            </a>
            <div className="mt-3 grid grid-cols-1 pl-px @min-[21rem]:grid-cols-2 @min-[38rem]:flex [&>*]:-mt-px">
              <a href={CONTRIBUTING_URL} className={secondary}>
                {copy.open.contributing}
              </a>
              <a href={ISSUES_URL} className={secondary}>
                {copy.open.issues}
              </a>
              <Link href={docsHref(locale, 'resources/release-status')} className={secondary}>
                {copy.open.releases}
              </Link>
              <Link href={docsHref(locale, 'reference/packages')} className={secondary}>
                {copy.open.packages}
              </Link>
            </div>
          </div>
          <p className="mt-6 text-ui-body text-muted">
            {licence.label}:{' '}
            <a href={LICENSE_MIT_URL} className="underline-offset-4 hover:underline">
              MIT
            </a>{' '}
            {licence.conjunction}{' '}
            <a href={LICENSE_APACHE_URL} className="underline-offset-4 hover:underline">
              Apache-2.0
            </a>
          </p>
        </div>
      </Ledger>
      {/* eslint-disable-next-line @next/next/no-img-element -- drawn once, at one size */}
      <img
        src={oddphin.src}
        alt={copy.start.mascot}
        width={oddphin.width}
        height={oddphin.height}
        loading="lazy"
        className="absolute right-[8cqw] -bottom-[14cqw] h-auto w-[52cqw] sm:right-[7cqw] sm:-bottom-[7cqw] sm:w-[34cqw] wide:w-[30cqw]"
      />
    </div>
  );
}

/**
 * The foot of the page: the two ways to begin, and beside them the one print the page carries,
 * drawn as sand on the field.
 */
function Start({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  return (
    <section
      aria-labelledby="start-title"
      data-track-section="start"
      data-track-placement="start"
      // A pixel under the foot of the page, as in `landing.module.css`: no light line between the two.
      className="on-field relative -mb-px overflow-hidden bg-field text-on-field"
    >
      <div className="relative z-1 px-(--gutter) pt-20 pb-10 wide:w-[52%] wide:pt-32 wide:pb-28">
        {/* Kept to two lines wide: on one it ran on into the sand of the print. */}
        <h2 id="start-title" className={cx(styles['title'], 'mb-8 wide:max-w-[9em]')}>
          <Phrases>{copy.start.title}</Phrases>
        </h2>
        <div>
          <Command
            command={CREATE_COMMAND}
            goal="new_app"
            onField
            labels={{
              copy: copy.agent.copyCommand,
              copied: copy.agent.commandCopied,
              failed: copy.agent.commandFailed,
            }}
          />
          <h3 className="mt-4 max-w-[30em] text-ui-body font-normal text-balance text-on-field-muted">
            <Prose>{copy.start.newApp}</Prose>
          </h3>
        </div>
        <a
          href={PRODUCT_HUNT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-14 block w-fit"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- Product Hunt's own badge */}
          <img
            alt={PRODUCT_HUNT_BADGE_ALT}
            width={250}
            height={54}
            loading="lazy"
            src={PRODUCT_HUNT_BADGE_URL}
          />
        </a>
      </div>
      <PrintSand
        src={greatWave.src}
        from={0.2}
        down={0.3}
        className="block aspect-100/62 w-full text-on-field wide:absolute wide:inset-y-0 wide:right-0 wide:aspect-auto wide:h-full wide:w-[60%]"
      />
    </section>
  );
}

export async function generateMetadata(props: {
  readonly params: Promise<{ readonly locale: string }>;
}): Promise<Metadata> {
  // The page below refuses a segment that is not a locale; metadata for one it would refuse is
  // metadata nobody reads, so this takes the default rather than throwing from here.
  const locale = frameLocale((await props.params).locale);
  const copy = dictionary(locale);
  return buildPageMetadata({
    locale,
    title: copy.meta.title,
    description: copy.meta.description,
    siteName: copy.meta.siteName,
    imageAlt: copy.meta.ogImageAlt,
  });
}

export default async function Home(props: {
  readonly params: Promise<{ readonly locale: string }>;
}): Promise<ReactNode> {
  const locale = resolveLocale((await props.params).locale);
  const copy = dictionary(locale);
  return (
    <div data-opens-on-field className={cx(styles['page'], 'bg-bg')}>
      <JsonLd
        data={landingStructuredData({
          name: copy.meta.siteName,
          // The first screen's own words: the page does not show the description a search result does.
          description: copy.hero.body.join(locale === 'en' ? ' ' : '').replaceAll('`', ''),
        })}
      />
      <div className={cx(styles['header'], 'bg-field wide:bg-transparent')}>
        <SiteHeader locale={locale} copy={copy} />
      </div>
      {/*
        `tabIndex={-1}` is what the header's skip link needs: a `main` is not focusable of itself, so
        following the fragment would scroll the page and leave the focus in the header, one Tab away
        from the link the reader just used to get past it.
      */}
      <main id="content" tabIndex={-1} className="outline-none">
        <Route locale={locale} copy={copy} />
        <Supported locale={locale} copy={copy} />
        <Commands locale={locale} copy={copy} />
        <Questions locale={locale} copy={copy} />
        <Open locale={locale} copy={copy} />
        <Start locale={locale} copy={copy} />
      </main>
      <SiteFooter locale={locale} copy={copy} credit={copy.start.print} />
      <LandingSectionViews locale={locale} />
    </div>
  );
}
