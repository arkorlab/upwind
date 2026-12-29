---
title: npm packages
description: npm packages run on Upwind as you install them. The ones checked on Cloudflare Workers, from PDF and Office files to AI SDKs, what to use in place of a native addon such as `bcrypt` or `better-sqlite3`, and what the build tells you.
---

Install a package, import it in your server code, and deploy. Upwind bundles it for Cloudflare Workers with Node.js built-ins and the WebAssembly embedded in its code. :badge[Next release]{tone="next"} Packages also find their installation directory and the files beside their code. You configure nothing for that, and the code you wrote for `next start` stays as it is.

This page lists packages that were checked on Workers, says what to use in place of the few that cannot run there, and explains what the build tells you about yours.

## Before you begin

- Have a project that builds with `upwind build`.
- For a package this page does not list, run the build and open the route in [`upwind preview`](/docs/deploy/preview): it runs your build on the Workers runtime, on your machine.

:::prompt{title="Check the npm packages this app uses" description="Paste into a coding agent in your Upwind project. It builds the app, reads what the build says of each package, tries the routes on the Workers runtime, and reports what to change."}
Check that the npm packages this Next.js app uses on the server run on Upwind, and report what to change.

1. Run the project's `build` script with the package manager this project already uses. If it fails, copy every line that names a package, and the route and the replacement beside it.
2. If it succeeds, copy the list the build printed under `@stayingupwind/adapter: Workers cannot run these parts`, if there is one, and, if `.arkor/dependencies.json` has `app.warnings`, the `package`, `what` and `at` of each entry. For each, say whether this app's own code uses that part of the package.
3. Search server code (`app/`, `pages/api/`, `proxy.ts`/`middleware.ts`, `instrumentation.ts`, `lib/` and what they import) for the packages in the tables "Native addons" and "Code made from strings" of https://upwind.surf/docs/develop/npm-packages.
4. Start `upwind preview --port 4320` in the background. Request each Route Handler that imports a package from steps 2 and 3 with a `GET`, where it has one, and note which answer 500 and the error in the preview's output. Stop the preview.
5. For each package that fails, suggest the replacement that page gives, with the files to change.

Do not change any code, dependency or configuration: this is a report only.
:::

## Packages that run as they are

Each of these was run in a Route Handler on the Workers runtime, in its newest release of December 2026, and gave the answer it gives under `next start`.

| For                   | Upwind 0.10.0                                                                                                                                                                                                                                                                                                | Also checked with :badge[Next release]{tone="next"} |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Reading PDF files     | `unpdf`, `pdf2json`, `pdfreader`                                                                                                                                                                                                                                                                             | `pdf-parse`, `pdfjs-dist`                           |
| Making PDF files      | `pdf-lib`, `jspdf`                                                                                                                                                                                                                                                                                           | `@react-pdf/renderer`, `pdfkit`                     |
| Office files          | `docx`, `mammoth`, `docxtemplater`, `exceljs`, `xlsx`, `pptxgenjs`, `csv-parse`, `papaparse`                                                                                                                                                                                                                 |                                                     |
| E-mail                | `resend`, `@sendgrid/mail`, `@react-email/render`, `mjml`, `juice`, `nodemailer` 9 and later                                                                                                                                                                                                                 |                                                     |
| AI                    | `ai`, `openai`, `@anthropic-ai/sdk`, `@langchain/openai`, `gpt-tokenizer`, `js-tiktoken`                                                                                                                                                                                                                     | `tiktoken`                                          |
| Services              | `stripe`, `@aws-sdk/client-s3`, `@supabase/supabase-js`, `firebase-admin/auth`, `octokit`, `@slack/web-api`, `@notionhq/client`, `algoliasearch`, `inngest`, `twilio`, `google-auth-library`, `@google-cloud/storage`, `@elastic/elasticsearch`, `@vercel/blob`, `@qdrant/js-client-rest`, `@discordjs/rest` |                                                     |
| Bots and live events  | `grammy`, `telegraf`, `pusher`                                                                                                                                                                                                                                                                               |                                                     |
| HTTP                  | `got`, `ky`, `form-data`, `axios`, `node-fetch`, `superagent`, `undici`, `eventsource`, `ws` as a client                                                                                                                                                                                                     |                                                     |
| SSH and SFTP          |                                                                                                                                                                                                                                                                                                              | `ssh2`, `ssh2-sftp-client`, `node-ssh`              |
| Sign-in and passwords | `better-auth`, `jose`, `jsonwebtoken`, `iron-session`, `bcryptjs`, `otplib`, `@simplewebauthn/server`, `crypto-js`, `hash-wasm`                                                                                                                                                                              |                                                     |
| HTML                  | `cheerio`, `linkedom`, `sanitize-html`, `turndown`, `@mozilla/readability`                                                                                                                                                                                                                                   | `jsdom`, `isomorphic-dompurify`                     |
| Markdown and code     | `marked`, `markdown-it`, `unified` with `remark-parse`, `remark-gfm`, `remark-rehype` and `rehype-stringify`, `gray-matter`, `highlight.js`, `prismjs`, `katex`, `shiki`                                                                                                                                     | `prettier`, `@babel/core`                           |
| XML, YAML, templates  | `fast-xml-parser`, `xml2js`, `js-yaml`, `mustache`, `liquidjs`                                                                                                                                                                                                                                               |                                                     |
| Checking data         | `zod`, `yup`, `joi`, `@cfworker/json-schema`                                                                                                                                                                                                                                                                 |                                                     |
| APIs                  | `hono`, `@trpc/server`, `graphql-yoga`, `@apollo/server`                                                                                                                                                                                                                                                     |                                                     |
| Pictures              | `jimp`, `qrcode`, `svgo`, `image-size`, `file-type`, `blurhash`, `echarts` as SVG                                                                                                                                                                                                                            |                                                     |
| Archives and uploads  | `archiver`, `jszip`, `adm-zip`, `fflate`, `busboy`, `formidable`                                                                                                                                                                                                                                             | `unzipper`                                          |
| Language              | `compromise`, `franc`, `i18next`, `libphonenumber-js`, `natural`                                                                                                                                                                                                                                             | `kuromoji`                                          |
| Dates                 | `dayjs`, `luxon`, `date-fns-tz`, `moment-timezone`, `rrule`, `ical-generator`                                                                                                                                                                                                                                |                                                     |
| SQL                   | `kysely`, `drizzle-orm`                                                                                                                                                                                                                                                                                      | `knex`                                              |
| Jobs, a few at a time | `p-limit`                                                                                                                                                                                                                                                                                                    | `p-queue`, `bottleneck`                             |
| Logs                  | `pino`, `pino-pretty`, `winston`, `consola`                                                                                                                                                                                                                                                                  |                                                     |
| Blockchains           | `ethers`, `viem`, `@solana/web3.js`                                                                                                                                                                                                                                                                          |                                                     |

Drivers and ORMs have a page of their own: [PostgreSQL, MySQL, MongoDB and Redis](/docs/storage/external-databases). For what differs with `ssh2`, see [SSH connections](/docs/develop/runtimes#ssh-connections-with-ssh2).

### Packages to name in `next.config`

Five of these need a line in the `next.config` of any Next.js app, on Workers or not: `tiktoken`, `knex`, `pdf-parse`, `pdfjs-dist` and `@babel/core`. It has Next.js load them as they are installed. Without it `next build` stops at them, or the route fails under `next start`:

```ts title="next.config.ts"
import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['pdf-parse', 'tiktoken'],
};

export default config;
```

:badge[Next release]{tone="next"} With that line they run on Workers as well. The build for Workers names `ssh2` itself. For `next dev` and for Node.js, name it too.

## Files a package reads :badge[Next release]{tone="next"}

Some packages read files of their own as they run: jsdom a style sheet, tiktoken the WebAssembly it counts with. The build ships them with the Function that uses the package, where the package looks for them.

Where your code points a package at its files, name them to Next.js too. kuromoji takes the directory of its dictionary:

```ts title="app/api/words/route.ts"
import path from 'node:path';

import kuromoji from 'kuromoji';

const dicPath = path.join(process.cwd(), 'node_modules/kuromoji/dict');

export async function GET(request: Request) {
  const text = new URL(request.url).searchParams.get('text') ?? '';
  const tokenizer = await new Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures>>(
    (resolve, reject) => {
      kuromoji.builder({ dicPath }).build((error, built) => {
        if (error) reject(error);
        else resolve(built);
      });
    },
  );
  return Response.json(tokenizer.tokenize(text).map((token) => token.surface_form));
}
```

```ts title="next.config.ts"
const config: NextConfig = {
  outputFileTracingIncludes: {
    '/api/words': ['./node_modules/kuromoji/dict/**'],
  },
};
```

A Function holds 64 MiB, code and files together. Where a package's files do not fit, the build [splits the app](/docs/develop/large-apps) to make room for them. Files that still do not fit are left out, and the build says which package's they are.

## Queues of jobs :badge[Next release]{tone="next"}

`p-queue` and Bottleneck run jobs a few at a time, such as the calls to an API that takes only so many at once. Keep the queue at module scope, as on Node.js. Upwind gives each request a queue of its own behind it, so no visitor waits for another's jobs, and the ones your code leaves in it are done after the answer, within the 30 seconds Workers allow. `octokit`, `@hubspot/api-client`, `@slack/web-api` and LangChain send their requests through such a queue.

The limit you set holds within a request. Workers run your app in many instances, so a limit for all visitors has to be counted outside them, which Bottleneck does in Redis:

```ts title="lib/reports.ts"
import Bottleneck from 'bottleneck';
import Redis from 'ioredis';

const limiter = new Bottleneck({
  id: 'reports',
  maxConcurrent: 2,
  datastore: 'ioredis',
  Redis,
  clientOptions: process.env.REDIS_URL,
});

export function fetchReport(url: string) {
  return limiter.schedule({ expiration: 10_000 }, () => fetch(url));
}
```

`expiration` frees the place of a job that was cut off.

## Native addons

Workers load no `.node` file, so a package that is nothing without its addon needs another in its place on a route that runs there. Each of these replacements was run on Workers:

| Package                                    | On Workers                                                                                                                                         |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bcrypt`                                   | `npm install bcrypt@npm:bcryptjs` installs bcryptjs under the same name. Your code stays as it is, and the hashes in your database still match.    |
| `@node-rs/bcrypt`                          | `bcryptjs`: `hash()` and `compare()`, with the same hashes.                                                                                        |
| `argon2`, `@node-rs/argon2`                | `hash-wasm`: `argon2id()` and `argon2Verify()`, with [the same hashes](#argon2-hashes).                                                            |
| `better-sqlite3`, `sqlite3`                | [D1](/docs/storage/database), Cloudflare's SQLite, which every app on Upwind has.                                                                  |
| `libsql`                                   | `@libsql/client/web`, for a database at Turso or on a server of your own. :badge[Next release]{tone="next"} `@libsql/client` as well.              |
| `sharp`                                    | [`next/image`](/docs/concepts/requests#_nextimage), with `deploy.images` set to `true`, resizes pictures on Cloudflare.                            |
| `canvas`, `@napi-rs/canvas`                | [`next/og`](https://nextjs.org/docs/app/api-reference/functions/image-response) draws pictures from JSX.                                           |
| `@resvg/resvg-js`                          | :badge[Next release]{tone="next"} `@resvg/resvg-wasm` draws the same pictures.                                                                     |
| Prisma 6, whose client loads a native file | :badge[Next release]{tone="next"} `engineType = "client"` in its schema, with a driver adapter: [Prisma](/docs/storage/external-databases#prisma). |

**Pages made at build time run in Node.js,** on the machine that builds, and Workers serve the result: a blog that measures its pictures with `sharp` in static pages deploys as it is. :badge[Next release]{tone="next"} Such pages can use any native addon.

To keep an addon in a route that runs for each request, [build for Node.js](/docs/deploy/node) with `upwind build --target=node`.

### argon2 hashes

`hash-wasm` checks the hashes `argon2` and `@node-rs/argon2` made, and makes ones they can check:

```ts title="lib/password.ts"
import { randomBytes } from 'node:crypto';

import { argon2id, argon2Verify } from 'hash-wasm';

export async function hashPassword(password: string) {
  return argon2id({
    password,
    salt: randomBytes(16),
    parallelism: 4,
    iterations: 3,
    memorySize: 65536,
    hashLength: 32,
    outputType: 'encoded',
  });
}

export async function checkPassword(hash: string, password: string) {
  return argon2Verify({ password, hash });
}
```

## Code made from strings

Workers run the code you deploy, and none made from a string while they serve: `new Function()` and `eval()` throw `EvalError: Code generation from strings disallowed for this context`. Packages that turn a schema or a template into a function that way have another form that runs:

| Package                  | On Workers                                                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ajv`                    | [Standalone code](https://ajv.js.org/standalone.html), which ajv writes for your schemas before the build. For a schema that is only known at run time, `@cfworker/json-schema`. |
| `handlebars`             | [Precompiled templates](https://handlebarsjs.com/installation/precompilation.html) with `handlebars/runtime`.                                                                    |
| `ejs`, `pug`, `nunjucks` | `liquidjs` or `mustache`.                                                                                                                                                        |
| `next-mdx-remote`        | Pages made at build time: list them in `generateStaticParams`, with `dynamicParams = false`.                                                                                     |
| `lodash`                 | All of it runs but `_.template`.                                                                                                                                                 |

## What the build tells you :badge[Next release]{tone="next"}

For the messages of 0.10.0, see [The build-time audits](/docs/develop/runtimes#the-build-time-audits).

### A build that stops

Where a route cannot work without a native addon, the build stops before anything is deployed. It names the package, the routes and what to use instead:

```text nocopy
@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:
  - bcrypt (/api/login): `npm install bcrypt@npm:bcryptjs` puts bcryptjs in its place, with the same functions and hashes
A Node.js server runs them: `upwind build --target=node` builds for one.
```

### A build that goes on

Many packages have a part that needs what Workers do not have, and run without it: jsdom uses `node:vm` for the scripts of a page, and knex loads migration files by name. The build goes on, and names each package and the part:

```text nocopy
@stayingupwind/adapter: Workers cannot run these parts of the packages this application uses. A route that needs one fails there, and nothing else does:
  - sharp: its native addon (/api/thumbnail). `next/image` resizes pictures without it
  - jsdom: node:vm
  - knex: modules loaded by a name worked out at run time
.arkor/dependencies.json says where each one is, under `warnings`.
```

A line here needs nothing from you unless your code uses that part. `.arkor/dependencies.json` has the file and the line of each, and `upwind preview` runs the route.

## Related

::::cards
:::card{title="Runtimes and compatibility" href="/docs/develop/runtimes"}
What a Function provides, and the audits at the end of a build.
:::

:::card{title="PostgreSQL, MySQL, MongoDB and Redis" href="/docs/storage/external-databases"}
The drivers and ORMs that work, and how each connects.
:::

:::card{title="Preview" href="/docs/deploy/preview"}
Run your build on the Workers runtime before you deploy it.
:::

:::card{title="Deploy on Node.js" href="/docs/deploy/node"}
A plain Node.js server, for native addons.
:::
::::
