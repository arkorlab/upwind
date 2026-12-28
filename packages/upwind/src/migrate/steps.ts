import { CRON_SECRET } from '../deploy/workers/protocol.ts';
import type { EditPlan } from './edits.ts';
import type { Manager } from './manager.ts';
import type { ProjectFacts } from './project.ts';
import { goInto, shellPath } from './shell.ts';
import type { WranglerItem, WranglerReport } from './wrangler.ts';

/**
 * What a migration leaves once its edits are made: the steps that are the person's own, the checks
 * that say it is done, and — apart from them, as it is no part of trying an app out — the plan of a
 * first deploy.
 */

/** How a package manager runs a package's binary, as a project installed with it does. */
function exec(manager: Manager, command: string): string {
  switch (manager) {
    case 'npm': {
      return `npx ${command}`;
    }
    case 'bun': {
      return `bunx ${command}`;
    }
    case 'pnpm':
    case 'yarn': {
      return `${manager} ${command}`;
    }
  }
}

/** A directory from a build script is one argument even when its name contains spaces. */
function target(directory: string): string {
  return directory === '.' ? '' : ` ${shellPath(directory)}`;
}

/** The same commands after a migration, at dev startup and after a build. */
export function buildAndPreview(
  manager: Manager,
  directory: string,
  webpack = false,
): { readonly build: string; readonly preview: string; readonly check: string } {
  const app = target(directory);
  const build = exec(manager, `upwind build${webpack ? ' --webpack' : ''}${app}`);
  const preview = exec(manager, `upwind preview${app}`);
  return { build, preview, check: `${preview} --check` };
}

/** The checks, in order, as they are run in the app's directory: none of them reaches an account. */
export function checksInApp(
  manager: Manager,
  directory = '.',
  webpack = false,
): readonly [install: string, build: string, check: string] {
  const { build, check } = buildAndPreview(manager, directory, webpack);
  return [`${manager} install`, build, check];
}

/** The checks, in order and in one shell, from where the person is. */
export function checks(
  manager: Manager,
  projectDir: string,
  directory: string,
  webpack: boolean,
): string[] {
  const going = goInto(projectDir);
  return [...(going === undefined ? [] : [going]), ...checksInApp(manager, directory, webpack)];
}

/** The plan of a first deploy, which reads a Cloudflare login where there is one. */
export function planning(
  manager: Manager,
  directory: string,
  webpack: boolean,
): { readonly command: string; readonly note: string } {
  return {
    command: exec(
      manager,
      `upwind deploy${target(directory)} --dry-run${webpack ? ' --webpack' : ''}`,
    ),
    note: 'it builds and says what a deploy would make, and makes nothing; it reads the Cloudflare token or Wrangler login this machine has, where it has one',
  };
}

/** A new upwind.config.ts would hide the site's existing JSON or JSONC settings. */
function bindingsExample(ready: readonly WranglerItem[], file: string): string[] {
  if (!file.endsWith('.ts')) {
    const bindings = Object.fromEntries(
      ready.map((item) => [item.name ?? 'BINDING', item.binding]),
    );
    return JSON.stringify({ deploy: { bindings } }, undefined, 2).split('\n');
  }
  return [
    '  export default {',
    '    deploy: {',
    '      bindings: {',
    ...ready.map((item) => `        ${item.name ?? 'BINDING'}: ${JSON.stringify(item.binding)},`),
    '      },',
    '    },',
    '  };',
  ];
}

function bindingsSnippet(items: readonly WranglerItem[], crons: number, file: string): string[] {
  const ready = items.filter((item) => item.readiness === 'ready' && item.binding !== undefined);
  if (ready.length === 0) {
    return [];
  }
  return [
    `add to ${file}, with each id from where it says:`,
    ...bindingsExample(ready, file),
    // The first configuration file there is the only one read.
    ...(crons > 0
      ? [
          'and, unless it names `crons` already, copy them there from vercel.json, which is not read beside it',
        ]
      : []),
  ];
}

/**
 * What takes the place of OpenNext's `getCloudflareContext()`. `cloudflare:workers` is imported where
 * the code runs, and past Turbopack: `next build` loads each page's module on Node.js, which has no
 * such module, so an `import` at its top fails the build.
 */
function contextStep(facts: ProjectFacts, version: string): string {
  const { installed, manager, openNext } = facts;
  const add = `${manager.name} add @stayingupwind/sdk@${version}`;
  return [
    `replace OpenNext's getCloudflareContext() in ${openNext.contextCalls.join(', ')}, which finds no context on upwind:`,
    "a KV namespace, R2 bucket or D1 database with the default import of '@stayingupwind/sdk/kv', '/blob' or '/db', which finds the only one of its kind in `upwind dev` and once deployed: deploy.bindings binds the one you have, with its data, and deploy.storage makes a new, empty one;",
    ...(installed.sdk === undefined
      ? [`the SDK is not in this app yet: \`${add}\`, in the app's directory, adds it;`]
      : []),
    "several of a kind by name, with `kv('NAME')`, `blob('NAME')` or `d1('NAME')`: `upwind dev` and `upwind build` bind a local store under each name deploy.storage and deploy.bindings give, and a name neither gives is undefined there;",
    "a Worker or a Durable Object of deploy.bindings by name too, with `service('NAME')` or `durableObject('NAME')`, and any other of its bindings with `const { env } = await import(/* turbopackIgnore: true */ 'cloudflare:workers')` inside the handler: these work once deployed, not in `upwind dev` or a preview;",
    'a variable with process.env',
  ].join('\n     ');
}

/**
 * The secret the project's cron routes check, which Vercel's own settings held: a deployment has the
 * secrets it is given and no others, and without this one each job is refused.
 */
function cronSecretStep(
  { vercel, upwindConfig }: ProjectFacts,
  config: string,
): string | undefined {
  if (vercel.cronSecretIn.length === 0 || upwindConfig?.namesCronSecret === true) {
    return undefined;
  }
  return [
    `give the cron jobs' ${CRON_SECRET}, which ${vercel.cronSecretIn.join(', ')} ${vercel.cronSecretIn.length === 1 ? 'reads' : 'read'}: \`upwind preview\` and \`upwind deploy\` take no secret from a .env file they are not given, and without it a route that checks it refuses each job;`,
    `with \`--env-file <file>\` on both, or by naming it in deploy.secrets of ${upwindConfig?.file ?? config} and setting it in the environment of both`,
    ...(upwindConfig === undefined
      ? ['— where you add that file, copy `crons` into it: vercel.json is not read beside it']
      : []),
  ].join('\n     ');
}

/** What is left once the edits are made: the person's own steps. */
export function remaining(
  facts: ProjectFacts,
  plan: EditPlan,
  wrangler: WranglerReport | undefined,
  version: string,
): string[] {
  const steps = [...plan.manual];
  const items = wrangler?.items ?? [];
  const config =
    facts.buildDirectory === '.' ? 'upwind.config.ts' : `${facts.buildDirectory}/upwind.config.ts`;
  const snippet = bindingsSnippet(items, facts.vercel.crons, facts.upwindConfig?.file ?? config);
  if (snippet.length > 0) {
    steps.push(snippet.join('\n     '));
  }
  const file = wrangler?.file ?? '';
  for (const item of items) {
    if (item.readiness === 'manual' || item.readiness === 'unsupported') {
      const named = item.name === undefined ? item.at : `${item.at} ${item.name}`;
      steps.push(`${file} ${named}: ${item.note}`);
    }
  }
  const cronSecret = cronSecretStep(facts, config);
  if (cronSecret !== undefined) {
    steps.push(cronSecret);
  }
  const { contextCalls, devInit } = facts.openNext;
  if (contextCalls.length > 0) {
    steps.push(contextStep(facts, version));
  }
  if (devInit) {
    steps.push(
      `${facts.nextConfig?.file ?? 'next.config'} calls initOpenNextCloudflareForDev(), which starts Wrangler's bindings for \`next dev\` with OpenNext: take the call and its import out once the app is no longer developed with OpenNext`,
    );
  }
  return steps;
}
