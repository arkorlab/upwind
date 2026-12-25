/**
 * The facts of this site that are the same in every language: where it is served from, and what it
 * points at.
 *
 * The origin is written out rather than read from the environment. There is one deployment of this
 * site and one name for it, and a canonical URL assembled from a variable is a canonical URL that
 * can be wrong in an environment nobody checked. The bare domain is the name, without `www`: every
 * absolute URL this site emits — canonical, hreflang, the sitemap, the Open Graph card — names it,
 * whichever of the site's other names a request came in by: `www.upwind.surf`, or
 * `stayingupwind.com`, where the site was before.
 */
export const SITE_URL = 'https://upwind.surf';

export const REPOSITORY_URL = 'https://github.com/arkorlab/upwind';
/** Who makes Upwind. The footer names them, and so does the structured data (`structured-data.ts`). */
export const MAKER_NAME = 'Arkor';
export const MAKER_URL = 'https://www.arkor.dev';
export const MAKER_GITHUB_URL = 'https://github.com/arkorlab';

export const ISSUES_URL = `${REPOSITORY_URL}/issues`;
export const CONTRIBUTING_URL = `${REPOSITORY_URL}/blob/main/CONTRIBUTING.md`;
export const LICENSE_MIT_URL = `${REPOSITORY_URL}/blob/main/LICENSE-MIT`;
export const LICENSE_APACHE_URL = `${REPOSITORY_URL}/blob/main/LICENSE-APACHE`;
/**
 * Where "npm" in the header and the footer goes.
 *
 * The CLI's own page, not the scope's: `npmjs.com/org/<scope>` and `npmjs.com/~<user>` are different
 * addresses depending on how the scope was registered, and a package page is the one that cannot be
 * the wrong guess. Each package in the table below links to its own anyway.
 */
export const NPM_URL = 'https://www.npmjs.com/package/upwind';

/**
 * The Product Hunt badge at the top of the landing page: the product's page, and the badge Product
 * Hunt draws for it. Both URLs, and the alt text, are Product Hunt's embed code as it gave them —
 * the badge's words are English on either page, because they are the words in the image.
 */
/** The nightly runs of Next.js's own deployment tests against what Upwind builds. */
export const DAILY_RUNS_URL = `${REPOSITORY_URL}/actions/workflows/deploy-tests.yaml`;

export const PRODUCT_HUNT_URL =
  'https://www.producthunt.com/products/upwind?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-upwind';
export const PRODUCT_HUNT_BADGE_URL =
  'https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1364693&theme=light&t=1797762491661';
export const PRODUCT_HUNT_BADGE_ALT =
  'Upwind - Open-source Next.js runtime for Cloudflare Workers | Product Hunt';

/** What the hero tells a reader to run, and the one command this site asks anybody to trust. */
export const CREATE_COMMAND = 'pnpm create upwind';
/**
 * What says how an existing app would change, and writes nothing. Works with any package manager.
 *
 * It starts npx from a new, empty directory and names the app by its path. Started in the app, npx
 * obeys the app's own `.npmrc`, which can name the registry `upwind` is downloaded from: a
 * repository a reader is only evaluating would choose the code this runs. An `mktemp` that fails
 * ends it before npx, as `cd ""` would have stayed in the app.
 */
export const CHECK_COMMAND =
  '(app="$PWD"; empty="$(mktemp -d)" && cd "$empty" && npx --yes upwind@latest migrate "$app" --dry-run)';

/**
 * What each step of the landing page prints or changes: the commands' own words, as the
 * documentation shows them, cut to the lines that say what happened. The same in every language.
 */
export const SAMPLES = {
  dev: '- Local:     http://127.0.0.1:3000\n✓ Next.js 16.5.3 ready in 1188ms',
  build: 'wrote .arkor/bundle.json\n(8 prerenders, 12 static files, 45 blobs)',
  preview: 'upwind preview --check',
  deploy: 'upwind deploy --dry-run',
  leave: '- "build": "upwind build"\n+ "build": "next build"',
} as const;

/**
 * The Next.js a reader can run this on.
 *
 * **The published adapter's range, not the repository's.** This page is read by somebody about to
 * run `pnpm create upwind`, and what they install is the release — so the number that matters is
 * `peerDependencies.next` of the `@stayingupwind/adapter` in this project's own lockfile, which is
 * the version that serves this very site. The working tree can already support a Next.js the
 * registry does not: naming that one here would send a reader to a version the package they install
 * refuses to build with.
 *
 * It is a copy, because the adapter's `exports` does not offer its `package.json` to be read. The
 * thing to check it against is one directory away — `web-site/pnpm-lock.yaml`, under
 * `@stayingupwind/adapter` — so a bump that moves the range moves it in the same diff as this line.
 */
export const SUPPORTED_NEXT_RANGE = '>=16.2.0 <17';

/** The npm scope the scoped libraries share; `upwind` and `create-upwind` sit outside it. */
const SCOPE = '@stayingupwind';

/**
 * The packages a reader can install, in the order they meet them: the command you run, the thing
 * that builds, the thing that serves, the vocabulary underneath, what an application reads its own
 * storage through, what signs its visitors in, and the scaffolder.
 *
 * **This list follows the registry, not `packages/`.** The repository can hold a package that has
 * not shipped yet — every row here is a link to npm, and a link to a version nobody can install is
 * a 404 on the day this site deploys, which is the day the change lands rather than the day it is
 * released. So a new package's row goes in **after** the release that published it, in the same
 * change that moves this project's own pin to it, and not in the version bump that precedes the
 * release — which merges first, and would stand the row up for however long the release then takes.
 * A first publish of a scoped name takes a token, a tag, a dispatch and somebody's approval, so
 * that is not a window to put a 404 in. The row is the whole edit, besides: no sentence in
 * `content/` counts these, so the list is the only place that knows how many there are.
 *
 * Each row's prose is the dictionary's (`content/`), because it is the only part of a row that is
 * written in a language. The names and the links are here.
 */
export const PACKAGES = [
  { id: 'upwind', name: 'upwind', directory: 'packages/upwind' },
  { id: 'adapter', name: `${SCOPE}/adapter`, directory: 'packages/adapter' },
  { id: 'runtime', name: `${SCOPE}/runtime`, directory: 'packages/runtime' },
  { id: 'core', name: `${SCOPE}/core`, directory: 'packages/core' },
  { id: 'sdk', name: `${SCOPE}/sdk`, directory: 'packages/sdk' },
  { id: 'auth', name: `${SCOPE}/auth`, directory: 'packages/auth' },
  { id: 'create', name: 'create-upwind', directory: 'packages/create-upwind' },
] as const;

export type PackageId = (typeof PACKAGES)[number]['id'];

export function npmUrl(name: string): string {
  return `https://www.npmjs.com/package/${name}`;
}

export function readmeUrl(directory: string): string {
  return `${REPOSITORY_URL}/tree/main/${directory}`;
}
