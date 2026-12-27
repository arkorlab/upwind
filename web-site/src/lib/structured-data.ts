import { type Locale, htmlLang, locales } from '@/i18n/locales.ts';

import { docsPageUrl } from './docs/paths.ts';
import { localePath } from './routes.ts';
import {
  COMMUNITY_PATH,
  LICENSE_APACHE_URL,
  LICENSE_MIT_URL,
  MAKER_GITHUB_URL,
  MAKER_NAME,
  MAKER_URL,
  NPM_URL,
  REPOSITORY_URL,
  SITE_URL,
} from './site.ts';

/**
 * What a page is, in schema.org's vocabulary, for `components/json-ld.tsx` to write.
 *
 * Every value here is one the page also shows its reader. That is the rule search engines hold
 * structured data to, and it is why there is no price, rating, review or date below: the page has
 * none to show.
 *
 * The `@id`s are the same on every page and in both languages, so a crawler reads one Upwind and
 * one Arkor rather than one of each per page.
 */

const MAKER_ID = `${SITE_URL}/#maker`;
const SITE_ID = `${SITE_URL}/#website`;
const SOFTWARE_ID = `${SITE_URL}/#software`;

export interface JsonLdDocument {
  readonly '@context': 'https://schema.org';
  readonly '@graph': readonly object[];
}

function graph(...nodes: readonly object[]): JsonLdDocument {
  return { '@context': 'https://schema.org', '@graph': nodes };
}

const maker = {
  '@type': 'Organization',
  '@id': MAKER_ID,
  name: MAKER_NAME,
  url: MAKER_URL,
  sameAs: [MAKER_GITHUB_URL],
};

/** The landing page: the site, the software it is about, and who makes it. */
export function landingStructuredData(input: {
  readonly name: string;
  readonly description: string;
}): JsonLdDocument {
  return graph(
    maker,
    {
      '@type': 'WebSite',
      '@id': SITE_ID,
      name: input.name,
      url: SITE_URL,
      inLanguage: locales.map((locale) => htmlLang[locale]),
      publisher: { '@id': MAKER_ID },
    },
    {
      '@type': 'SoftwareSourceCode',
      '@id': SOFTWARE_ID,
      name: input.name,
      description: input.description,
      url: SITE_URL,
      codeRepository: REPOSITORY_URL,
      license: [LICENSE_MIT_URL, LICENSE_APACHE_URL],
      sameAs: [NPM_URL],
      author: { '@id': MAKER_ID },
    },
  );
}

/** The community page: a page of this site about the people who build the software. */
export function communityStructuredData(input: {
  readonly locale: Locale;
  readonly name: string;
  readonly description: string;
}): JsonLdDocument {
  const url = new URL(localePath(input.locale, COMMUNITY_PATH), SITE_URL).href;
  return graph(maker, {
    '@type': 'WebPage',
    '@id': `${url}#page`,
    name: input.name,
    description: input.description,
    url,
    inLanguage: htmlLang[input.locale],
    isPartOf: { '@id': SITE_ID },
    about: { '@id': SOFTWARE_ID },
    publisher: { '@id': MAKER_ID },
  });
}

/** A documentation page, and where it sits: the documentation's front page, then this one. */
export function docsStructuredData(input: {
  readonly locale: Locale;
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  /** The first breadcrumb, as the page shows it. */
  readonly docsLabel: string;
}): JsonLdDocument {
  const url = docsPageUrl(input.slug, input.locale);
  const article = {
    '@type': 'TechArticle',
    '@id': `${url}#article`,
    headline: input.title,
    description: input.description,
    url,
    inLanguage: htmlLang[input.locale],
    isPartOf: { '@id': SITE_ID },
    about: { '@id': SOFTWARE_ID },
    author: { '@id': MAKER_ID },
    publisher: { '@id': MAKER_ID },
  };
  if (input.slug === '') {
    return graph(maker, article);
  }
  return graph(maker, article, {
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: input.docsLabel,
        item: docsPageUrl('', input.locale),
      },
      { '@type': 'ListItem', position: 2, name: input.title, item: url },
    ],
  });
}
