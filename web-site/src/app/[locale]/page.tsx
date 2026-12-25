import type { Metadata } from 'next';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';

import { pageField, stepCentre } from '@/brand/upwind/boundary.ts';
import { LandingSectionViews } from '@/components/analytics/landing-section-views.tsx';
import { Label } from '@/components/brand/label.tsx';
import { Crest, PageDust, Ripples } from '@/components/brand/sand.tsx';
import { buttonClasses } from '@/components/docs/button.ts';
import { CopyButton } from '@/components/docs/copy-button.tsx';
import { cx } from '@/components/docs/cx.ts';
import { JsonLd } from '@/components/json-ld.tsx';
import { AskPrompt } from '@/components/landing/ask-prompt.tsx';
import { Command } from '@/components/landing/command.tsx';
import oddphin from '@/components/landing/oddphin.webp';
import { PromptButton } from '@/components/landing/prompt-button.tsx';
import { Prose } from '@/components/prose.tsx';
import { SiteFooter } from '@/components/site-footer.tsx';
import { SiteHeader } from '@/components/site-header.tsx';
import type { Copy } from '@/content/copy.ts';
import { dictionary } from '@/content/dictionary.ts';
import type { Locale } from '@/i18n/locales.ts';
import { frameLocale, resolveLocale } from '@/i18n/resolve-locale.ts';
import { AGENT_GOALS, type AgentGoal, type LandingSection } from '@/lib/analytics/events.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { COMMANDS, DECIDE_OPTIONS, GOAL_GUIDES, REASONS, SERVED } from '@/lib/landing.ts';
import { buildPageMetadata } from '@/lib/metadata.ts';
import {
  CHECK_COMMAND,
  CONTRIBUTING_URL,
  CREATE_COMMAND,
  ISSUES_URL,
  LICENSE_APACHE_URL,
  LICENSE_MIT_URL,
  PRODUCT_HUNT_BADGE_ALT,
  PRODUCT_HUNT_BADGE_URL,
  PRODUCT_HUNT_URL,
  REPOSITORY_URL,
  SUPPORTED_NEXT_RANGE,
} from '@/lib/site.ts';
import { landingStructuredData } from '@/lib/structured-data.ts';

import styles from '@/components/landing/landing.module.css';

/**
 * The landing page, in one of two languages, rendered from the dictionary it is handed.
 *
 * It is written for a reader who will hand the work to a coding agent. The first screen says what
 * Upwind is and has one filled button, which copies the prompt that checks their app. Down the route
 * is what happens after it, in order: the prompt, the reply, the choice, the other prompts, the
 * reasons. Under that, on plain paper, is what a reader looks up. Every list is a list of links into
 * the documentation (`lib/landing.ts`), and the page holds no facts of its own: the words come from
 * `content/`, the names and links from `lib/`.
 */

const INLINE_LINK = 'underline underline-offset-4 hover:no-underline';
/** A row of a list, ruled off from the next. */
const ROW = 'border-b border-current/25 py-3';

/** The goal the page opens on: the diagnosis, which writes nothing. */
const FIRST_GOAL = AGENT_GOALS[0];

/** Where the page shows a goal's prompt: what a copy that was refused selects. */
function promptId(goal: AgentGoal): string {
  return `prompt-${goal}`;
}

function Hero({ copy }: { readonly copy: Copy }): ReactNode {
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
      <div className={cx(styles['intro'], 'on-field max-wide:mt-6')}>
        <p className={styles['body']}>
          <Prose>{copy.hero.body}</Prose>
        </p>
        <div className="mt-6">
          <PromptButton
            goal={FIRST_GOAL}
            prompt={copy.agent.goals[FIRST_GOAL].prompt}
            textId={promptId(FIRST_GOAL)}
            labels={{
              copy: copy.hero.copyPrompt,
              copied: copy.hero.copied,
              failed: copy.hero.copyFailed,
            }}
          >
            <span className="flex gap-x-6 text-ui-body font-medium">
              <a href="#ask" className={INLINE_LINK}>
                {copy.hero.readPrompt}
              </a>
              <a href="#commands" className={INLINE_LINK}>
                {copy.hero.cli}
              </a>
            </span>
          </PromptButton>
        </div>
      </div>
    </section>
  );
}

/**
 * The route, in the order it happens. The first stands on paper and they alternate from there; the
 * field, the sand and the places all follow from this list, so a step is added or moved here.
 */
const STEPS = [
  { name: 'ask', label: { ja: '依頼', en: 'Ask' } },
  { name: 'reply', label: { ja: '返答', en: 'Reply' } },
  { name: 'decide', label: { ja: '判断', en: 'Decide' } },
  { name: 'goals', label: { ja: '目的', en: 'Goals' } },
  { name: 'why', label: { ja: '理由', en: 'Why' } },
] as const satisfies readonly {
  readonly name: keyof Copy['handoff'];
  readonly label: { readonly ja: string; readonly en: string };
}[];
type StepName = (typeof STEPS)[number]['name'];

const TURNS = Math.ceil(STEPS.length / 2);
const FIELD = pageField(TURNS);

function Ask({ copy }: { readonly copy: Copy }): ReactNode {
  return (
    <AskPrompt
      goal={FIRST_GOAL}
      prompt={copy.agent.goals[FIRST_GOAL].prompt}
      textId={promptId(FIRST_GOAL)}
      copy={copy.handoff.ask}
      labels={{
        copy: copy.agent.copyPrompt,
        copied: copy.agent.copied,
        failed: copy.agent.copyFailed,
      }}
    />
  );
}

function Reply({ copy }: { readonly copy: Copy }): ReactNode {
  const { reply } = copy.handoff;
  return (
    <dl className="border-t border-current">
      {reply.rows.map((row) => (
        <div
          key={row.term}
          className={cx(ROW, 'grid gap-x-5 wide:grid-cols-[7.5em_minmax(0,1fr)]')}
        >
          <dt className="font-semibold">{row.term}</dt>
          <dd className="text-on-field-muted">{row.description}</dd>
        </div>
      ))}
      <p className={styles['note']}>{reply.caption}</p>
    </dl>
  );
}

function Decide({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  return (
    <ul className="border-t border-current text-ui-title font-medium">
      {DECIDE_OPTIONS.map(({ id, slug }) => (
        <li key={id} className={ROW}>
          <Link href={docsHref(locale, slug)} className={INLINE_LINK}>
            {copy.handoff.decide.options[id]}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The other goals, each a prompt to copy and the guide it is told to read. A prompt is on the page
 * whole, under its name, so what would be sent is read before anything is, script or no script.
 */
function Goals({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  const labels = {
    copy: copy.agent.copyPrompt,
    copied: copy.agent.copied,
    failed: copy.agent.copyFailed,
  };
  return (
    <ul className="border-t border-current">
      {AGENT_GOALS.slice(1).map((goal) => (
        <li key={goal} className="relative border-b border-current/25 py-2">
          <details name="goal" className={styles['goal']}>
            <summary>{copy.agent.goals[goal].label}</summary>
            <pre id={promptId(goal)} tabIndex={0} className={styles['prompt']}>
              {copy.agent.goals[goal].prompt}
            </pre>
            <p className="mt-2 text-ui-body">
              <Link href={docsHref(locale, GOAL_GUIDES[goal])} className={INLINE_LINK}>
                {copy.handoff.goals.guide}
              </Link>
            </p>
          </details>
          <span className="max-wide:mt-1 max-wide:block wide:absolute wide:top-2 wide:right-0">
            <CopyButton
              value={copy.agent.goals[goal].prompt}
              textId={promptId(goal)}
              labels={labels}
              tracking={{ event: 'landing:agent_prompt_copy', properties: { goal_name: goal } }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Why({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  return (
    <dl className="border-t border-current">
      {REASONS.map((reason) => (
        <div key={reason.id} className={ROW}>
          <dt className="text-ui-title font-semibold">
            <Link
              href={`${docsHref(locale, reason.slug)}${'hash' in reason ? `#${reason.hash}` : ''}`}
              className={INLINE_LINK}
            >
              <Prose>{copy.handoff.why.items[reason.id].term}</Prose>
            </Link>
          </dt>
          <dd className="mt-1 text-reading-small text-muted">
            <Prose>{copy.handoff.why.items[reason.id].description}</Prose>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function StepBody({
  name,
  locale,
  copy,
}: {
  readonly name: StepName;
  readonly locale: Locale;
  readonly copy: Copy;
}): ReactNode {
  return {
    ask: <Ask copy={copy} />,
    reply: <Reply copy={copy} />,
    decide: <Decide locale={locale} copy={copy} />,
    goals: <Goals locale={locale} copy={copy} />,
    why: <Why locale={locale} copy={copy} />,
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
  const entry = STEPS[index];
  if (entry === undefined) {
    return null;
  }
  const { name, label } = entry;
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
        <Label {...label} className={styles['label']} />
        <div className="min-w-0">
          <h2 id={`${name}-title`} className={styles['title']}>
            {copy.handoff[name].title}
          </h2>
          <p className={cx(styles['body'], 'mt-3 mb-5 wide:mt-[1.2cqw] wide:mb-[1.8cqw]')}>
            <Prose>{copy.handoff[name].body}</Prose>
          </p>
          <StepBody name={name} locale={locale} copy={copy} />
        </div>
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
      <Hero copy={copy} />
      <div aria-hidden="true" className={styles['art']}>
        <Ripples className="absolute inset-0 size-full" />
        <div className={cx(styles['crest'], 'absolute inset-x-0 top-0')}>
          <Crest from="field" seed={0} art />
        </div>
        <Label
          ja="風紋"
          en="Wind ripples"
          className="absolute right-(--gutter) bottom-6 z-2 bg-bg text-[0.9375rem] wide:top-[40cqw] wide:bottom-auto"
        />
      </div>
      {STEPS.map(({ name }, index) => (
        <RouteStep key={name} index={index} locale={locale} copy={copy} />
      ))}
    </div>
  );
}

/** A section on plain paper: its label at the side, its rows ruled off from one another. */
function Ledger({
  name,
  label,
  title,
  body,
  children,
}: {
  readonly name: LandingSection;
  readonly label: { readonly ja: string; readonly en: string };
  readonly title: string;
  readonly body: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section
      id={name}
      aria-labelledby={`${name}-title`}
      data-track-section={name}
      data-track-placement={name}
      className="grid scroll-mt-4 grid-cols-[auto_minmax(0,1fr)] gap-x-[clamp(1.375rem,6cqw,7rem)] px-(--gutter) pt-20 wide:pt-32"
    >
      <Label
        {...label}
        className="self-start text-[1.3125rem] font-semibold wide:text-[1.625rem]"
      />
      <div className="max-w-5xl min-w-0">
        <h2
          id={`${name}-title`}
          className="text-[clamp(1.875rem,4.2cqw,4rem)]/[1.08] font-[650] tracking-[-0.05em] text-balance"
        >
          {title}
        </h2>
        <p className="mt-5 max-w-[38em] text-reading text-pretty">
          <Prose>{body}</Prose>
        </p>
        {children}
      </div>
    </section>
  );
}

function Commands({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  const reference = docsHref(locale, 'reference/cli');
  return (
    <Ledger
      name="commands"
      label={{ ja: '手順', en: 'Commands' }}
      title={copy.commands.title}
      body={copy.commands.body}
    >
      <h3 className="mt-10 mb-3 text-ui-title font-semibold">
        <Link href={docsHref(locale, GOAL_GUIDES[FIRST_GOAL])} className={INLINE_LINK}>
          {copy.commands.checkLabel}
        </Link>
      </h3>
      <Command
        command={CHECK_COMMAND}
        goal={FIRST_GOAL}
        labels={{
          copy: copy.agent.copyCommand,
          copied: copy.agent.commandCopied,
          failed: copy.agent.copyFailed,
        }}
      />
      <p className={styles['note']}>
        <Prose>{copy.commands.checkNote}</Prose>
      </p>
      <dl className="mt-10 border-t border-fg">
        {COMMANDS.map((command) => (
          <div
            key={command}
            className="grid gap-x-8 gap-y-1 border-b border-line py-4 wide:grid-cols-[13rem_minmax(0,1fr)]"
          >
            <dt translate="no" className="font-mono text-ui-title font-semibold tracking-normal">
              <Link href={`${reference}#upwind-${command}`} className={INLINE_LINK}>
                upwind {command}
              </Link>
            </dt>
            <dd className="text-reading-small text-muted">
              <Prose>{copy.commands.items[command]}</Prose>
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 text-ui-title font-medium">
        <Link href={reference} className={INLINE_LINK}>
          {copy.commands.reference}
        </Link>
      </p>
    </Ledger>
  );
}

function Serves({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  return (
    <Ledger
      name="serves"
      label={{ ja: '対応', en: 'Serves' }}
      title={copy.serves.title}
      body={copy.serves.body}
    >
      <ul className="mt-10 flex flex-wrap gap-2 text-ui-title font-medium">
        {SERVED.map(({ id, slug }) => (
          <li key={id}>
            <Link
              href={docsHref(locale, slug)}
              className="flex min-h-11 items-center border border-line px-4 transition-colors hover:border-frame"
            >
              <Prose>{copy.serves.items[id]}</Prose>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-6 flex flex-wrap items-baseline gap-x-7 gap-y-2 text-ui-title font-medium">
        <span>
          {copy.serves.rangeLabel}{' '}
          <code className="font-mono tracking-normal">{SUPPORTED_NEXT_RANGE}</code>
        </span>
        <Link href={docsHref(locale, 'concepts/nextjs-support')} className={INLINE_LINK}>
          {copy.serves.more}
        </Link>
      </p>
    </Ledger>
  );
}

function Open({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  const { licence } = copy.open;
  return (
    <Ledger
      name="open"
      label={{ ja: '公開', en: 'Open' }}
      title={copy.open.title}
      body={copy.open.body}
    >
      <p className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-4 text-ui-title font-medium">
        <a href={REPOSITORY_URL} className={buttonClasses({ variant: 'primary', size: 'md' })}>
          {copy.open.star}
        </a>
        <a href={CONTRIBUTING_URL} className={INLINE_LINK}>
          {copy.open.contributing}
        </a>
        <a href={ISSUES_URL} className={INLINE_LINK}>
          {copy.open.issues}
        </a>
        <Link href={docsHref(locale, 'resources/release-status')} className={INLINE_LINK}>
          {copy.open.releases}
        </Link>
        <Link href={docsHref(locale, 'reference/packages')} className={INLINE_LINK}>
          {copy.open.packages}
        </Link>
      </p>
      <p className="mt-6 text-reading-small text-muted">
        {licence.label}:{' '}
        <a href={LICENSE_MIT_URL} className={INLINE_LINK}>
          MIT
        </a>{' '}
        {licence.conjunction}{' '}
        <a href={LICENSE_APACHE_URL} className={INLINE_LINK}>
          Apache-2.0
        </a>
        {licence.note}
      </p>
    </Ledger>
  );
}

function Start({ locale, copy }: { readonly locale: Locale; readonly copy: Copy }): ReactNode {
  return (
    <div className="mt-[38cqw] bg-field wide:mt-[12cqw]">
      <div className="relative">
        <Crest from="bg" seed={5} />
        {/* eslint-disable-next-line @next/next/no-img-element -- drawn once, at one size */}
        <img
          src={oddphin.src}
          alt={copy.start.mascot}
          width={oddphin.width}
          height={oddphin.height}
          loading="lazy"
          className="absolute right-[7cqw] bottom-[calc(100%-4.2cqw)] h-auto w-[26cqw] wide:w-[15cqw]"
        />
      </div>
      <section
        aria-labelledby="start-title"
        data-track-section="start"
        data-track-placement="start"
        className={cx(styles['close'], 'on-field text-on-field wide:-mt-[5cqw]')}
      >
        <h2 id="start-title" className={styles['title']}>
          {copy.start.title}
        </h2>
        <p className={cx(styles['body'], 'mt-5 mb-7')}>
          <Prose>{copy.start.body}</Prose>
        </p>
        <PromptButton
          goal={FIRST_GOAL}
          prompt={copy.agent.goals[FIRST_GOAL].prompt}
          textId={promptId(FIRST_GOAL)}
          labels={{
            copy: copy.hero.copyPrompt,
            copied: copy.hero.copied,
            failed: copy.hero.copyFailed,
          }}
        >
          <Link
            href={docsHref(locale, '')}
            className={cx(INLINE_LINK, 'text-ui-title font-medium')}
          >
            {copy.start.docs}
          </Link>
        </PromptButton>
        <h3 className="mt-8 mb-2 text-ui-title font-semibold">{copy.start.newApp}</h3>
        <Command
          command={CREATE_COMMAND}
          goal="new_app"
          onField
          labels={{
            copy: copy.agent.copyCommand,
            copied: copy.agent.commandCopied,
            failed: copy.agent.copyFailed,
          }}
        />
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
      </section>
    </div>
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
    <div className={styles['page']}>
      <JsonLd
        data={landingStructuredData({
          name: copy.meta.siteName,
          description: copy.meta.description,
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
        <Commands locale={locale} copy={copy} />
        <Serves locale={locale} copy={copy} />
        <Open locale={locale} copy={copy} />
        <Start locale={locale} copy={copy} />
      </main>
      <SiteFooter locale={locale} copy={copy} />
      <LandingSectionViews locale={locale} />
    </div>
  );
}
