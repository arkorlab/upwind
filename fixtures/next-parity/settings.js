/**
 * The settings each build of this application is made with, by the name `PARITY` gives: what
 * changes the path a page is found by, a rule is asked of and a proxy reads, alone and together.
 */
export const SETTINGS = {
  plain: {},
  slash: { basePath: '/docs', trailingSlash: true },
  i18n: { i18n: { locales: ['en', 'ja'], defaultLocale: 'en' } },
  'i18n-slash': {
    trailingSlash: true,
    i18n: { locales: ['en', 'ja'], defaultLocale: 'en', localeDetection: false },
  },
  'i18n-base': {
    basePath: '/docs',
    trailingSlash: true,
    i18n: { locales: ['en', 'ja'], defaultLocale: 'ja' },
  },
};

/**
 * The first release whose `next start` reads a path with a locale as a deployment does. The ones
 * before it found the App Router's pages behind the default locale as well, and the oldest held no
 * rule of `next.config.js` of a page's props there.
 */
export const LOCALES_SINCE = [16, 5];

export const SETTING = process.env.PARITY ?? 'plain';
