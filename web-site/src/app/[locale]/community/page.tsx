import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Label } from '@/components/brand/label.tsx';
import { BesideField, Crest, Ripples } from '@/components/brand/sand.tsx';
import { cx } from '@/components/docs/cx.ts';
import { GitHubMark, Icon } from '@/components/docs/icon.tsx';
import { JsonLd } from '@/components/json-ld.tsx';
import { Prose } from '@/components/prose.tsx';
import { SiteFooter } from '@/components/site-footer.tsx';
import { SiteHeader } from '@/components/site-header.tsx';
import {
  COMMUNITY_COPY,
  type CommunityCopy,
  PEOPLE,
  type Person,
  REVIEWS,
} from '@/content/community.ts';
import { dictionary } from '@/content/dictionary.ts';
import type { Locale } from '@/i18n/locales.ts';
import { frameLocale, resolveLocale } from '@/i18n/resolve-locale.ts';
import { avatarPath, profileUrl, sentUrl } from '@/lib/community.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { buildPageMetadata } from '@/lib/metadata.ts';
import { COMMUNITY_PATH, DISCORD_URL, NEW_ISSUE_URL, REPOSITORY_URL } from '@/lib/site.ts';
import { communityStructuredData } from '@/lib/structured-data.ts';

import styles from '@/components/community/community.module.css';

/**
 * The community: the people who build Upwind, and the two places where they meet.
 *
 * The people come first and take the most room, each by their own picture, their name and one thing
 * they did. Their pictures are the only colour on the site: they are somebody's face, not a decoration,
 * and in one ink the photographs could not be told apart. The last place on the wall is empty, and
 * says how it is taken.
 *
 * Under them GitHub and Discord stand side by side on the two fields, as equals: what is done with the
 * code is done on one, and what is talked over on the other.
 */

const LINK = 'inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline';

/** Small text, with room around it for a finger. */
const SENT = 'inline-block py-1.5 underline-offset-4 hover:underline';

function fill(text: string, values: Readonly<Record<string, string | number>>): string {
  return text.replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(values[name]));
}

/** Where somebody is reached, by the placeholder a sentence has for it. */
const REACH: Readonly<Record<string, { readonly name: string; readonly url: string }>> = {
  '{github}': { name: 'GitHub', url: NEW_ISSUE_URL },
  '{discord}': { name: 'Discord', url: DISCORD_URL },
};

/** A sentence whose placeholders are links. */
function Reach({ children }: { readonly children: string }): ReactNode {
  return children.split(/(\{\w+\})/u).map((part) => {
    const place = REACH[part];
    return place === undefined ? (
      <Prose key={part}>{part}</Prose>
    ) : (
      <a
        key={part}
        href={place.url}
        className="py-1.5 underline underline-offset-4 hover:no-underline"
      >
        {place.name}
      </a>
    );
  });
}

function Arrow(): ReactNode {
  return <Icon name="arrow-right" className="size-4" />;
}

function Tile({
  person,
  early,
  locale,
  words,
}: {
  readonly person: Person;
  /** On the first screen, so that its picture is not waited for. */
  readonly early: boolean;
  readonly locale: Locale;
  readonly words: CommunityCopy;
}): ReactNode {
  const { login, sent, numbers, did } = person;
  const work = words.sent[sent];
  return (
    <li className={styles['person']}>
      {/* The name beside it is the same link, for a keyboard and for whoever hears the page. */}
      <a href={profileUrl(login)} tabIndex={-1} aria-hidden="true" className={styles['face']}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a file of this site, at the one size it is drawn */}
        <img
          src={avatarPath(login)}
          alt=""
          width={400}
          height={400}
          decoding="async"
          loading={early ? 'eager' : 'lazy'}
        />
      </a>
      <div className={styles['said']}>
        <p className={styles['name']} translate="no">
          <a href={profileUrl(login)} className="underline-offset-4 hover:underline">
            {login}
          </a>
        </p>
        <p className={styles['did']}>
          <Prose>{did[locale]}</Prose>
        </p>
        <p className={cx(styles['sent'], 'text-on-field-muted')}>
          <a href={sentUrl(person)} className={SENT}>
            {fill(numbers.length === 1 ? work.one : work.many, {
              n: numbers.length === 1 ? numbers[0] : numbers.length,
            })}
          </a>
        </p>
      </div>
    </li>
  );
}

function People({
  locale,
  words,
}: {
  readonly locale: Locale;
  readonly words: CommunityCopy;
}): ReactNode {
  return (
    <section className="on-field bg-field text-on-field">
      <div className={styles['wall']}>
        <div data-track-placement="community_top" className={styles['intro']}>
          <h1 className={styles['title']}>
            {words.title.map((line, index) => (
              <span key={line} className="block">
                {/* The space is for whoever hears the lines as one sentence. */}
                {index === 0 ? '' : ' '}
                {line}
              </span>
            ))}
          </h1>
          <p className={styles['lead']}>
            <Prose>{fill(words.lead, { count: PEOPLE.length })}</Prose>
          </p>
          <p className="mt-6 flex flex-wrap gap-3">
            <a
              href={DISCORD_URL}
              className={cx(
                styles['button'],
                'border-on-field bg-on-field text-field hover:bg-transparent hover:text-on-field',
              )}
            >
              <Icon name="messages-square" />
              {words.discord}
            </a>
            <a
              href={REPOSITORY_URL}
              className={cx(styles['button'], 'border-on-field hover:bg-on-field hover:text-field')}
            >
              <GitHubMark />
              {words.star}
            </a>
          </p>
          <Label text={words.label} className={styles['label'] ?? ''} />
        </div>
        {/* `role`: Safari does not call a list whose own box is gone a list. */}
        <ul role="list" data-track-placement="community_people" className={styles['people']}>
          {PEOPLE.map((person, index) => (
            <Tile
              key={person.login}
              person={person}
              early={index < 4}
              locale={locale}
              words={words}
            />
          ))}
          <li className={styles['person']}>
            <div className={styles['face']}>
              <Ripples margin={0.06} className="text-on-field" />
            </div>
            <div className={styles['said']}>
              <p className={styles['name']}>{words.next.name}</p>
              <p className={styles['did']}>{words.next.how}</p>
              <p className={cx(styles['sent'], 'text-on-field-muted')}>
                <Link href={docsHref(locale, 'resources/contributing')} className={SENT}>
                  {words.next.start}
                </Link>
              </p>
            </div>
          </li>
        </ul>
      </div>
      <p
        data-track-placement="community_people"
        className={cx(styles['listed'], 'text-on-field-muted')}
      >
        <Reach>{words.listed}</Reach>
      </p>
    </section>
  );
}

function Places({
  locale,
  words,
}: {
  readonly locale: Locale;
  readonly words: CommunityCopy;
}): ReactNode {
  const { github, chat } = words;
  return (
    <div data-track-placement="community_join" className={styles['places']}>
      <BesideField className="max-wide:hidden" />
      <section
        aria-labelledby="github"
        className={cx(
          styles['place'],
          styles['github'],
          'on-field text-on-field max-wide:bg-field',
        )}
      >
        <h2 id="github" className={styles['heading']}>
          <GitHubMark className="size-[0.86em]" />
          GitHub
        </h2>
        <p className={cx(styles['words'], 'mt-6 font-medium')}>
          <Prose>{github.body}</Prose>
        </p>
        {github.reviews.map((line, index) => (
          <p
            key={line}
            className={cx(styles['words'], index === 0 && 'mt-2', 'text-on-field-muted')}
          >
            <Prose>
              {fill(line, {
                asOf: REVIEWS.asOf[locale],
                merged: REVIEWS.merged,
                quick: REVIEWS.withinTwoDays,
                lines: REVIEWS.fewestLines,
              })}
            </Prose>
          </p>
        ))}
        <ul className={cx(styles['words'], 'mt-6 grid justify-items-start gap-y-3')}>
          <li>
            <a href={NEW_ISSUE_URL} className={LINK}>
              {github.report}
              <Arrow />
            </a>
          </li>
          <li>
            <Link href={docsHref(locale, 'resources/contributing')} className={LINK}>
              {github.contribute}
              <Arrow />
            </Link>
          </li>
          <li>
            <a href={REPOSITORY_URL} className={LINK}>
              {github.star}
              <Arrow />
            </a>
          </li>
        </ul>
      </section>
      <div className="wide:hidden">
        <Crest from="field" seed={3} />
      </div>
      <section aria-labelledby="discord" className={cx(styles['place'], styles['discord'])}>
        <h2 id="discord" className={styles['heading']}>
          <Icon name="messages-square" className="size-[0.92em]" />
          Discord
        </h2>
        <p className={cx(styles['words'], 'mt-6 font-medium')}>
          <Prose>{chat.body}</Prose>
        </p>
        <p className="mt-6">
          <a
            href={DISCORD_URL}
            className={cx(
              styles['button'],
              'border-inverse-bg bg-inverse-bg text-inverse-fg hover:bg-transparent hover:text-fg',
            )}
          >
            <Icon name="messages-square" />
            {words.discord}
          </a>
        </p>
      </section>
    </div>
  );
}

export async function generateMetadata(props: {
  readonly params: Promise<{ readonly locale: string }>;
}): Promise<Metadata> {
  const locale = frameLocale((await props.params).locale);
  const { meta } = COMMUNITY_COPY[locale];
  const site = dictionary(locale).meta;
  return buildPageMetadata({
    locale,
    path: COMMUNITY_PATH,
    title: meta.title,
    description: meta.description,
    siteName: site.siteName,
    imagePath: `${COMMUNITY_PATH}/opengraph-image`,
    imageAlt: meta.imageAlt,
  });
}

export default async function Community(props: {
  readonly params: Promise<{ readonly locale: string }>;
}): Promise<ReactNode> {
  const locale = resolveLocale((await props.params).locale);
  const copy = dictionary(locale);
  const words = COMMUNITY_COPY[locale];
  return (
    <div data-opens-on-field className={cx(styles['page'], 'bg-bg')}>
      <JsonLd
        data={communityStructuredData({
          locale,
          name: words.title.join(locale === 'en' ? ' ' : ''),
          description: fill(words.lead, { count: PEOPLE.length }),
        })}
      />
      <div className="bg-field">
        <SiteHeader locale={locale} copy={copy} />
      </div>
      {/* `tabIndex={-1}` is what the header's skip link needs, as on the landing page. */}
      <main id="content" tabIndex={-1} className="outline-none">
        <People locale={locale} words={words} />
        <Places locale={locale} words={words} />
      </main>
      <SiteFooter locale={locale} copy={copy} />
    </div>
  );
}
