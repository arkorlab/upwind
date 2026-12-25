import type { Metadata } from 'next';
import type { CSSProperties, ReactNode } from 'react';

import { pageField, stepCentre } from '@/brand/upwind/boundary.ts';
import { LandingSectionViews } from '@/components/analytics/landing-section-views.tsx';
import { Label } from '@/components/brand/label.tsx';
import { Crest, PageDust, Ripples } from '@/components/brand/sand.tsx';
import { cx } from '@/components/docs/cx.ts';
import { CreateCommand } from '@/components/landing/create-command.tsx';
import oddphin from '@/components/landing/oddphin.webp';
import { Prose } from '@/components/prose.tsx';
import { SiteFooter } from '@/components/site-footer.tsx';
import { SiteHeader } from '@/components/site-header.tsx';
import type { Copy } from '@/content/copy.ts';
import { dictionary } from '@/content/dictionary.ts';
import type { Locale } from '@/i18n/locales.ts';
import { frameLocale, resolveLocale } from '@/i18n/resolve-locale.ts';
import type { LandingSection } from '@/lib/analytics/events.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { buildPageMetadata } from '@/lib/metadata.ts';
import {
  CONTRIBUTING_URL,
  ISSUES_URL,
  LICENSE_APACHE_URL,
  LICENSE_MIT_URL,
  npmUrl,
  PACKAGES,
  PRODUCT_HUNT_BADGE_ALT,
  PRODUCT_HUNT_BADGE_URL,
  PRODUCT_HUNT_URL,
  readmeUrl,
  SAMPLES,
  SUPPORTED_NEXT_RANGE,
} from '@/lib/site.ts';

import styles from '@/components/landing/landing.module.css';

/**
 * The landing page, in one of two languages, rendered from the dictionary it is handed.
 *
 * Down the route, one field says one thing: a command, what it does, what it prints. Under it, on
 * plain paper, is what a reader checks before deciding. The page holds no facts of its own: the words
 * come from `content/`, the names and links from `lib/site.ts`.
 */

const INLINE_LINK = 'underline underline-offset-4 hover:no-underline';
const SMALL_LINK = 'text-ui-body underline-offset-4 hover:underline';

function commandLabels(copy: Copy) {
  return { copy: copy.hero.copyCommand, copied: copy.hero.copied, failed: copy.hero.copyFailed };
}

function Hero({ copy }: { readonly copy: Copy }): ReactNode {
  return (
    <section data-track-section="hero" className={styles['hero']}>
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
          <CreateCommand labels={commandLabels(copy)} />
        </div>
      </div>
    </section>
  );
}

/**
 * The route, in the order a reader runs it. The first stands on paper and they alternate from there;
 * the field, the sand and the places all follow from this list, so a step is added or moved here.
 */
const STEPS = [
  { name: 'dev', label: { ja: '開発', en: 'Develop' } },
  { name: 'build', label: { ja: '構築', en: 'Build' } },
  { name: 'preview', label: { ja: '確認', en: 'Preview' } },
  { name: 'deploy', label: { ja: '公開', en: 'Deploy' } },
  { name: 'leave', label: { ja: '自由', en: 'Leave' }, sentence: true },
] as const satisfies readonly {
  readonly name: keyof Copy['steps'];
  readonly label: { readonly ja: string; readonly en: string };
  /** The title is a sentence, not a command: set smaller, and allowed to wrap. */
  readonly sentence?: boolean;
}[];

const TURNS = Math.ceil(STEPS.length / 2);
const FIELD = pageField(TURNS);

function RouteStep({ index, copy }: { readonly index: number; readonly copy: Copy }): ReactNode {
  const entry = STEPS[index];
  if (entry === undefined) {
    return null;
  }
  const { name, label } = entry;
  const sentence = 'sentence' in entry;
  const onField = index % 2 === 1;
  return (
    <>
      {index === 0 ? null : (
        <div className={cx(styles['crest'], onField && 'bg-field')}>
          <Crest from={onField ? 'bg' : 'field'} seed={index} />
        </div>
      )}
      <section
        aria-labelledby={`${name}-title`}
        data-track-section={name}
        data-track-placement={name}
        className={cx(styles['step'], onField && `on-field ${styles['onField']}`)}
        style={{ '--at': stepCentre(index) } as CSSProperties}
      >
        <Label {...label} className={styles['label']} />
        <div className="min-w-0">
          <h2
            id={`${name}-title`}
            translate={sentence ? undefined : 'no'}
            className={cx(styles['title'], sentence && styles['sentence'])}
          >
            {copy.steps[name].title}
          </h2>
          <p className={cx(styles['body'], 'my-4 wide:my-[1.6cqw]')}>
            <Prose>{copy.steps[name].body}</Prose>
          </p>
          <pre tabIndex={0} translate="no" className={styles['sample']}>
            {SAMPLES[name]}
          </pre>
        </div>
      </section>
    </>
  );
}

function Route({ copy }: { readonly copy: Copy }): ReactNode {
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
        <RouteStep key={name} index={index} copy={copy} />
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
      aria-labelledby={`${name}-title`}
      data-track-section={name}
      data-track-placement={name}
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-[clamp(1.375rem,6cqw,7rem)] px-(--gutter) pt-20 wide:pt-32"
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

function Serves({ copy }: { readonly copy: Copy }): ReactNode {
  return (
    <Ledger
      name="serves"
      label={{ ja: '対応', en: 'Serves' }}
      title={copy.serves.title}
      body={copy.serves.body}
    >
      <dl className="mt-10 border-t border-fg">
        {copy.serves.items.map((item) => (
          <div
            key={item.term}
            className="grid gap-x-8 gap-y-1 border-b border-line py-4 wide:grid-cols-[13rem_minmax(0,1fr)]"
          >
            <dt className="text-ui-title font-semibold">
              <Prose>{item.term}</Prose>
            </dt>
            <dd className="text-reading-small text-muted">
              <Prose>{item.description}</Prose>
            </dd>
          </div>
        ))}
        <div className="grid gap-x-8 gap-y-1 py-4 wide:grid-cols-[13rem_minmax(0,1fr)]">
          <dt className="text-ui-title font-semibold">{copy.serves.rangeLabel}</dt>
          <dd className="text-reading-small text-muted">
            <code className="block font-mono font-medium text-fg">{SUPPORTED_NEXT_RANGE}</code>
            {copy.serves.rangeNote}
          </dd>
        </div>
      </dl>
    </Ledger>
  );
}

function Packages({ copy }: { readonly copy: Copy }): ReactNode {
  return (
    <Ledger
      name="packages"
      label={{ ja: '部品', en: 'Packages' }}
      title={copy.packages.title}
      body={copy.packages.body}
    >
      <ul className="mt-10 border-t border-fg">
        {PACKAGES.map((entry) => (
          <li
            key={entry.id}
            className="grid gap-x-8 gap-y-1 border-b border-line py-4 wide:grid-cols-[13rem_minmax(0,1fr)_auto]"
          >
            <code className="font-mono text-ui-label font-semibold tracking-normal">
              {entry.name}
            </code>
            <p className="text-reading-small text-muted">
              <Prose>{copy.packages.summaries[entry.id]}</Prose>
            </p>
            <span className="flex gap-4">
              <a href={npmUrl(entry.name)} className={SMALL_LINK}>
                {copy.packages.npmLabel}
              </a>
              <a href={readmeUrl(entry.directory)} className={SMALL_LINK}>
                {copy.packages.readmeLabel}
              </a>
            </span>
          </li>
        ))}
      </ul>
    </Ledger>
  );
}

function Status({ copy }: { readonly copy: Copy }): ReactNode {
  const { licence } = copy.status;
  return (
    <Ledger
      name="status"
      label={{ ja: '現在', en: 'Status' }}
      title={copy.status.title}
      body={copy.status.body}
    >
      <ul className="mt-10 border-t border-fg text-reading-small">
        {copy.status.points.map((point) => (
          <li key={point} className="border-b border-line py-4">
            <Prose>{point}</Prose>
          </li>
        ))}
      </ul>
      <p className="mt-6 flex flex-wrap gap-x-7 gap-y-3 text-ui-title font-medium">
        <a href={CONTRIBUTING_URL} className={INLINE_LINK}>
          {copy.status.contributing}
        </a>
        <a href={ISSUES_URL} className={INLINE_LINK}>
          {copy.status.issues}
        </a>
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
        <h2 id="start-title" className={cx(styles['title'], styles['sentence'])}>
          {copy.start.title}
        </h2>
        <p className={cx(styles['body'], 'mt-5 mb-7')}>
          <Prose>{copy.start.body}</Prose>
        </p>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-5">
          <CreateCommand labels={commandLabels(copy)} />
          <a href={docsHref(locale, '')} className={cx(INLINE_LINK, 'text-ui-title font-medium')}>
            {copy.start.docs}
          </a>
        </div>
        <a
          href={PRODUCT_HUNT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-14 inline-block"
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
      <div className={cx(styles['header'], 'bg-field wide:bg-transparent')}>
        <SiteHeader locale={locale} copy={copy} />
      </div>
      {/*
        `tabIndex={-1}` is what the header's skip link needs: a `main` is not focusable of itself, so
        following the fragment would scroll the page and leave the focus in the header, one Tab away
        from the link the reader just used to get past it.
      */}
      <main id="content" tabIndex={-1} className="outline-none">
        <Route copy={copy} />
        <Serves copy={copy} />
        <Packages copy={copy} />
        <Status copy={copy} />
        <Start locale={locale} copy={copy} />
      </main>
      <SiteFooter locale={locale} copy={copy} />
      <LandingSectionViews locale={locale} />
    </div>
  );
}
