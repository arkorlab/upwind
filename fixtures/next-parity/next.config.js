import { SETTING, SETTINGS } from './settings.js';

const settings = SETTINGS[SETTING];

/** @type {import('next').NextConfig} */
export default {
  ...settings,
  // One name for a page's props in the deployment and under `next start`, which are built apart.
  generateBuildId: () => 'parity',
  poweredByHeader: false,
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Parity-Every', value: 'yes' },
        // One the edge has no use for itself, and a browser does.
        { key: 'Document-Policy', value: 'js-profiling' },
        { key: 'Content-Security-Policy', value: "script-src 'self'" },
      ],
    },
    // A condition is held to the whole value: `www.example.test` is another host.
    {
      source: '/:path*',
      has: [{ type: 'host', value: 'example.test' }],
      headers: [{ key: 'X-Parity-Host', value: 'apex' }],
    },
    {
      source: '/:path*',
      missing: [{ type: 'header', key: 'x-plan', value: 'beta' }],
      headers: [{ key: 'X-Parity-Plan', value: 'none' }],
    },
    // What a condition matched is filled in, on a page as on a file.
    {
      source: '/:path*',
      has: [{ type: 'query', key: 'lang', value: '(?<lang>[a-z]+)' }],
      headers: [{ key: 'X-Parity-Lang', value: ':lang' }],
    },
    // Asked of the path the client asked for, never of the one a rewrite leads to.
    { source: '/about', headers: [{ key: 'X-Parity-About', value: 'yes' }] },
    { source: '/company', headers: [{ key: 'X-Parity-Company', value: 'yes' }] },
    { source: '/article/:slug', headers: [{ key: 'X-Parity-Slug', value: ':slug' }] },
    // A file compressed before the build, which its rule alone tells a browser.
    {
      source: '/data.json.br',
      headers: [
        { key: 'Content-Encoding', value: 'br' },
        { key: 'Content-Type', value: 'application/json' },
      ],
    },
  ],
  redirects: async () => [
    // The proxy rewrites onto every path this claims: it is asked of what the client asked for.
    { source: '/kept/:path*', destination: '/:path*', permanent: false },
    { source: '/old', destination: '/about', permanent: true },
    { source: '/latest', destination: '/article/最新', permanent: false },
    { source: '/news/:path*', destination: '/posts/:path*', permanent: false },
    {
      source: '/:path*',
      has: [
        { type: 'host', value: 'example.test' },
        { type: 'query', key: 'canonical' },
      ],
      destination: 'https://www.example.test/:path*',
      permanent: true,
    },
    // Everything goes to one page, whose own scripts under `/_next` do not.
    {
      source: '/:path((?!closed).*)',
      has: [{ type: 'header', key: 'x-closed' }],
      destination: '/closed',
      permanent: false,
    },
    ...(settings.i18n === undefined
      ? []
      : [{ source: '/ja/only', destination: '/ja/about', locale: false, permanent: false }]),
  ],
  rewrites: async () => ({
    beforeFiles: [{ source: '/ahead.txt', destination: '/hello.txt' }],
    afterFiles: [
      { source: '/company', destination: '/about' },
      { source: '/find/:term', destination: '/seen?term=:term' },
      { source: '/find-app/:term', destination: '/app-seen?term=:term' },
      { source: '/health', destination: '/api/hello' },
      { source: '/health-app', destination: '/app-handler' },
      { source: '/readme', destination: '/hello.txt' },
      { source: '/gone', destination: '/404' },
    ],
    fallback: [{ source: '/anything/:path*', destination: '/about' }],
  }),
};
