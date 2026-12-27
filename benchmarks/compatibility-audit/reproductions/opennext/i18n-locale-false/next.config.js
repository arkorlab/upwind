module.exports = {
  i18n: { locales: ['en', 'sv'], defaultLocale: 'en', localeDetection: false },
  redirects: () => [
    { source: '/:locale/old', destination: '/sv', permanent: false, locale: false },
  ],
};
