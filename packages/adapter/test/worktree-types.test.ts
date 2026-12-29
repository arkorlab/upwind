import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  link as hardLink,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import typescript from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { beginBuild, type BuildConfig } from '../src/build-config.ts';
import { git, repository } from './checkouts.ts';

vi.mock(import('node:fs'), { spy: true });

/**
 * What the type check of a build starts from: TypeScript's record of the one before it, while that
 * holds, and in a new worktree the record of another checkout of the repository, where the project
 * has Next.js start from its cache.
 */

const RECORD = '.next/cache/.tsbuildinfo';
/** What a build of Next.js takes once it has begun, and has until it ends: another is refused then. */
const LOCK = '.next/lock';
const HOUR_MS = 3_600_000;
/** The directories of a small application's packages, and more than a build could look through. */
const MANY = 5000;
const SEEDED = { experimental: { turbopackSeedCacheFromWorktree: true }, typescript: {} };
const ALONE = { experimental: {}, typescript: {} };

const OPTIONS = {
  module: 'esnext',
  moduleResolution: 'bundler',
  incremental: true,
  noLib: true,
  types: [],
};

function tsconfig(options: Readonly<Record<string, unknown>> = {}, rest = {}): string {
  return JSON.stringify({
    ...rest,
    compilerOptions: { ...OPTIONS, ...options },
    include: ['*.ts'],
  });
}

const APP = {
  'package.json': '{ "name": "shop", "private": true }',
  'tsconfig.json': tsconfig(),
  // What TypeScript has to know of the language, in place of its own megabytes of it.
  'globals.d.ts': `interface Array<T> {}
interface Boolean {}
interface CallableFunction {}
interface Function {}
interface IArguments {}
interface NewableFunction {}
interface Number {}
interface Object {}
interface RegExp {}
interface String {}
`,
  'price.ts': 'export const price: number = 1;\n',
  'cart.ts': "import { price } from './price';\nexport const total: number = price;\n",
  'about.ts': "export const about: string = 'us';\n",
};
const SOURCES = Object.keys(APP).filter((name) => name.endsWith('.ts'));
const NOT_A_NUMBER = "Type 'string' is not assignable to type 'number'.";

/** Checks a project's types as Next.js has TypeScript do it, and says which files that came to look at. */
function check(project: string): { readonly looked: Set<string>; readonly errors: string[] } {
  const { fileNames, options } = typescript.parseJsonConfigFileContent(
    typescript.readConfigFile(path.join(project, 'tsconfig.json'), (file) =>
      typescript.sys.readFile(file),
    ).config,
    typescript.sys,
    project,
  );
  const program = typescript.createIncrementalProgram({
    rootNames: fileNames,
    options: { ...options, noEmit: true, tsBuildInfoFile: path.join(project, RECORD) },
  });
  const looked = new Set<string>();
  const errors: string[] = [];
  for (;;) {
    const next = program.getSemanticDiagnosticsOfNextAffectedFile();
    if (next === undefined) break;
    if ('fileName' in next.affected) looked.add(path.basename(next.affected.fileName));
    for (const { messageText } of next.result) {
      errors.push(typescript.flattenDiagnosticMessageText(messageText, '\n'));
    }
  }
  program.emit();
  return { looked, errors };
}

/** The start of a production build of a project with this `next.config`. */
function begin(project: string, config: unknown = SEEDED): void {
  // Each is a build of its own, which another process would run.
  vi.stubEnv('UPWIND_BUILD_BEGUN', '');
  beginBuild(config as BuildConfig, project);
}

/** What the processes of the builds that have begun are still to do as they end, the last one last. */
const ending: (() => void)[] = [];

/** The end of the process of the build that began last. */
function end(): void {
  ending.pop()?.();
}

/** A build, as far as types go. */
function build(project: string, config: unknown = SEEDED): ReturnType<typeof check> {
  begin(project, config);
  const checked = check(project);
  end();
  return checked;
}

/** Has `project` hold the record of a check that a build made `hours` ago. */
async function recordIn(project: string, text: string, hours: number): Promise<void> {
  begin(project);
  const file = path.join(project, RECORD);
  await writeFile(file, text);
  const written = new Date(Date.now() - hours * HOUR_MS);
  await utimes(file, written, written);
  end();
}

const recordOf = async (project: string): Promise<string> =>
  readFile(path.join(project, RECORD), 'utf8');

/** The time that a file written now has. */
async function timeOnDisk(project: string): Promise<number> {
  const file = path.join(path.dirname(project), 'clock');
  await writeFile(file, '');
  const { ctimeMs } = await stat(file);
  return ctimeMs;
}

/** In place of what is in a file: that there is none any more, nor a directory of the name. */
const GONE = 'gone';

/** Writes these files in `project`; a value that starts with `->` is a link, as an install makes it. */
async function put(project: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(project, name);
    const isLink = text.startsWith('->');
    // A file is written over, by which its directory stays as it was.
    if (isLink || text === GONE) await rm(file, { recursive: true, force: true });
    if (text === GONE) continue;
    await mkdir(path.dirname(file), { recursive: true });
    await (isLink ? symlink(text.slice(2), file) : writeFile(file, text));
  }
  // The clock of a disk goes in steps, and what is written after this is to have a later time.
  const time = await timeOnDisk(project);
  await vi.waitUntil(async () => (await timeOnDisk(project)) > time, { interval: 1 });
}

/**
 * An import that the configuration leads to `count.ts`, and one that leads to `label.ts`: a file that
 * refers to both is not looked at again as the first is led to the second.
 */
const COUNT = 'export const unit: number = 1;\n';
const LABEL = "export const unit: string = 'one';\n";
const importing = (unit: string, count: string, label: string): string => {
  return `import { unit } from '${unit}';
import '${count}';
import '${label}';
export const units: number = unit;
`;
};
const BESIDE = {
  'count.ts': COUNT,
  'label.ts': LABEL,
  'units.ts': importing('#unit', './count', './label'),
};

/** What a build says of a worktree that takes the record of `project`. */
function startsFrom(project: string): string {
  return `@stayingupwind/adapter: this worktree starts from the type check kept in ${path.join(project, RECORD)}`;
}

/** What says where an import leads: what every checkout has of it, and what one then has in its place. */
interface Place {
  readonly place: string;
  readonly before: Readonly<Record<string, string>>;
  readonly after: Readonly<Record<string, string>>;
}

const ALIAS: Place = {
  place: 'an alias of `tsconfig.json`',
  before: { ...BESIDE, 'tsconfig.json': tsconfig({ paths: { '#unit': ['./count.ts'] } }) },
  after: { 'tsconfig.json': tsconfig({ paths: { '#unit': ['./label.ts'] } }) },
};

const LINKED: Place = {
  place: 'the `exports` of a package of the repository',
  before: {
    'units.ts': importing('@shop/units', '@shop/units/count', '@shop/units/label'),
    'packages/units/count.ts': COUNT,
    'packages/units/label.ts': LABEL,
    'packages/units/package.json':
      '{ "exports": { ".": "./count.ts", "./count": "./count.ts", "./label": "./label.ts" } }',
    'node_modules/@shop/units': '->../../packages/units',
  },
  after: {
    'packages/units/package.json':
      '{ "exports": { ".": "./label.ts", "./count": "./count.ts", "./label": "./label.ts" } }',
  },
};

/** A package that nothing links: the files of a record alone say that it is there. */
const UNLINKED: Place = {
  place: 'the `imports` of a package that nothing links',
  before: {
    'units.ts': "import './packages/units/src/units';\n",
    'packages/units/src/count.ts': COUNT,
    'packages/units/src/label.ts': LABEL,
    'packages/units/src/units.ts': importing('#unit', './count', './label'),
    'packages/units/package.json': '{ "imports": { "#unit": "./src/count.ts" } }',
  },
  after: { 'packages/units/package.json': '{ "imports": { "#unit": "./src/label.ts" } }' },
};

/** What leads its imports where it has no `package.json` of its own. */
const AROUND = { 'package.json': '{ "imports": { "#unit": "./packages/units/src/label.ts" } }' };

/** One whose `package.json` is a link, in a directory that has all it is asked for. */
const MANIFEST_LINK = {
  ...UNLINKED.before,
  'lib/count.json': '{ "imports": { "#unit": "./src/count.ts" } }',
  'lib/label.json': '{ "imports": { "#unit": "./src/label.ts" } }',
  'packages/units/package.json': '->../../lib/count.json',
  'packages/units/node_modules/.keep': '',
};

/** One of two packages with the same files, each in a directory that has all it is asked for. */
const twin = (name: string): Readonly<Record<string, string>> => {
  return {
    [`lib/${name}/src/count.ts`]: COUNT,
    [`lib/${name}/src/label.ts`]: LABEL,
    [`lib/${name}/src/units.ts`]: importing('#unit', './count', './label'),
    [`lib/${name}/package.json`]: `{ "imports": { "#unit": "./src/${name}.ts" } }`,
    [`lib/${name}/node_modules/.keep`]: '',
  };
};

const INSTALLED: Place = {
  place: 'the `exports` of an installed package',
  before: {
    'units.ts': importing('units', 'units/count', 'units/label'),
    'node_modules/units/count.d.ts': 'export declare const unit: number;',
    'node_modules/units/label.d.ts': 'export declare const unit: string;',
    'node_modules/units/package.json':
      '{ "exports": { ".": "./count.d.ts", "./count": "./count.d.ts", "./label": "./label.d.ts" } }',
  },
  after: {
    'node_modules/units/package.json':
      '{ "exports": { ".": "./label.d.ts", "./count": "./count.d.ts", "./label": "./label.d.ts" } }',
  },
};

/** An alias of an installed package that `tsconfig.json` extends. */
const INSTALLED_CONFIGURATION = {
  ...BESIDE,
  'tsconfig.json': tsconfig({}, { extends: '@shop/config/next.json' }),
  'node_modules/@shop/config/next.json':
    '{ "compilerOptions": { "paths": { "#unit": ["../../../count.ts"] } } }',
};

const INNER_LINK: Place = {
  place: 'a nested dependency link in an unlinked package',
  before: {
    'units.ts': "import './packages/units/index';\n",
    'packages/units/index.ts': importing('unit', 'count', 'label'),
    'packages/units/node_modules/count/index.d.ts': 'export declare const unit: number;',
    'packages/units/node_modules/label/index.d.ts': 'export declare const unit: string;',
    'packages/units/node_modules/unit': '->count',
  },
  after: { 'packages/units/node_modules/unit': '->label' },
};

/** One that is a package no more, and has its imports led by the package around it. */
const NO_PACKAGE: Place = {
  place: 'the `package.json` that a package has no more',
  before: { ...UNLINKED.before, ...AROUND },
  after: { 'packages/units/package.json': GONE },
};

/** One that has a link of its own, by this name. */
const linking = (name: string, link: string): Readonly<Record<string, string>> => {
  return {
    'units.ts': "import './packages/units/src/units';\n",
    'lib/count/index.ts': COUNT,
    'lib/label/index.ts': LABEL,
    'packages/units/src/units.ts': importing(name, '../../../lib/count', '../../../lib/label'),
    [`packages/units/node_modules/${name}`]: link,
  };
};

const PLACES: readonly Place[] = [
  ALIAS,
  {
    place: 'an alias of what `tsconfig.json` extends',
    before: {
      ...BESIDE,
      'tsconfig.json': tsconfig({}, { extends: './config/base' }),
      'config/base.json': '{ "extends": ["../config/paths.json"] } // The rest.',
      'config/paths.json': '{ "compilerOptions": { "paths": { "#unit": ["../count.ts"] } } }',
    },
    after: {
      'config/paths.json': '{ "compilerOptions": { "paths": { "#unit": ["../label.ts"] } } }',
    },
  },
  {
    place: 'an alias of what it extends in a directory that is a link',
    before: {
      ...BESIDE,
      'tsconfig.json': tsconfig({}, { extends: './config/paths.json' }),
      'of/count/paths.json': '{ "compilerOptions": { "paths": { "#unit": ["../count.ts"] } } }',
      'of/label/paths.json': '{ "compilerOptions": { "paths": { "#unit": ["../label.ts"] } } }',
      config: '->of/count',
    },
    after: { config: '->of/label' },
  },
  {
    place: 'an alias of a package that `tsconfig.json` extends',
    before: {
      ...BESIDE,
      'tsconfig.json': tsconfig({}, { extends: '@shop/config' }),
      'packages/config/package.json': '\u{FEFF}{ "tsconfig": "./next.json" }',
      'packages/config/next.json':
        '{ "compilerOptions": { "paths": { "#unit": ["../../count.ts"] } } }',
      'node_modules/@shop/config': '->../../packages/config',
    },
    after: {
      'packages/config/next.json':
        '{ "compilerOptions": { "paths": { "#unit": ["../../label.ts"] } } }',
    },
  },
  {
    place: 'the `imports` of `package.json`',
    before: { ...BESIDE, 'package.json': '{ "imports": { "#unit": "./count.ts" } }' },
    after: { 'package.json': '{ "imports": { "#unit": "./label.ts" } }' },
  },
  LINKED,
  {
    place: 'the `exports` of one whose files have the names of its link',
    before: { ...LINKED.before, 'tsconfig.json': tsconfig({ preserveSymlinks: true }) },
    after: LINKED.after,
  },
  {
    place: 'the `types` of a package that are outside of it',
    before: {
      'units.ts': importing('units', './lib/count', './lib/label'),
      'lib/count.ts': COUNT,
      'lib/label.ts': LABEL,
      'packages/units/package.json': '{ "types": "../../lib/count.ts" }',
      'node_modules/units': '->../packages/units',
    },
    after: { 'packages/units/package.json': '{ "types": "../../lib/label.ts" }' },
  },
  {
    place: 'the order of the conditions in `exports`',
    before: {
      ...LINKED.before,
      'packages/units/package.json':
        '{ "exports": { ".": { "default": "./count.ts", "types": "./label.ts" }, "./*": "./*.ts" } }',
    },
    after: {
      'packages/units/package.json':
        '{ "exports": { ".": { "types": "./label.ts", "default": "./count.ts" }, "./*": "./*.ts" } }',
    },
  },
  UNLINKED,
  {
    place: 'where a `package.json` that is a link leads',
    before: MANIFEST_LINK,
    after: { 'packages/units/package.json': '->../../lib/label.json' },
  },
  {
    place: 'the file that a `package.json` is a link to',
    before: MANIFEST_LINK,
    after: { 'lib/count.json': '{ "imports": { "#unit": "./src/label.ts" } }' },
  },
  {
    place: 'one that a `package.json` is a link to, and that is gone',
    before: { ...MANIFEST_LINK, ...AROUND },
    after: { 'lib/count.json': GONE },
  },
  {
    place: 'where a link to the directory of a package leads',
    before: {
      'units.ts': "import './units/src/units';\n",
      ...twin('count'),
      ...twin('label'),
      units: '->lib/count',
    },
    after: { units: '->lib/label' },
  },
  NO_PACKAGE,
  INSTALLED,
  INNER_LINK,
  {
    place: 'a link to a package of the repository in one that nothing links',
    before: linking('unit', '->../../../lib/count'),
    after: { 'packages/units/node_modules/unit': '->../../../lib/label' },
  },
  {
    place: 'one in a scope there',
    before: linking('@shop/unit', '->../../../../lib/count'),
    after: { 'packages/units/node_modules/@shop/unit': '->../../../../lib/label' },
  },
  {
    place: 'a link that a package has no more',
    before: { ...linking('unit', '->../../../lib/count'), 'node_modules/unit': '->../lib/label' },
    after: { 'packages/units/node_modules/unit': GONE },
  },
  {
    place: 'one in a scope that it has no more',
    before: {
      ...linking('@shop/unit', '->../../../../lib/count'),
      'node_modules/@shop/unit': '->../../lib/label',
    },
    after: { 'packages/units/node_modules/@shop/unit': GONE },
  },
  {
    place: 'the `node_modules` that it has no more',
    before: { ...linking('unit', '->../../../lib/count'), 'node_modules/unit': '->../lib/label' },
    after: { 'packages/units/node_modules': GONE },
  },
  {
    place: 'a pnpm link to one of two versions of a package',
    before: {
      'units.ts': importing('unit', 'count', 'label'),
      'node_modules/.pnpm/unit@1/node_modules/unit/index.d.ts':
        'export declare const unit: number;',
      'node_modules/.pnpm/unit@2/node_modules/unit/index.d.ts':
        'export declare const unit: string;',
      'node_modules/count': '->.pnpm/unit@1/node_modules/unit',
      'node_modules/label': '->.pnpm/unit@2/node_modules/unit',
      'node_modules/unit': '->.pnpm/unit@1/node_modules/unit',
    },
    after: { 'node_modules/unit': '->.pnpm/unit@2/node_modules/unit' },
  },
  {
    place: 'the name a package is installed by',
    before: {
      'units.ts': importing('unit', 'count', 'label'),
      'node_modules/.pnpm/count@1/node_modules/count/index.d.ts':
        'export declare const unit: number;',
      'node_modules/.pnpm/label@1/node_modules/label/index.d.ts':
        'export declare const unit: string;',
      'node_modules/count': '->.pnpm/count@1/node_modules/count',
      'node_modules/label': '->.pnpm/label@1/node_modules/label',
      'node_modules/unit': '->.pnpm/count@1/node_modules/count',
    },
    after: { 'node_modules/unit': '->.pnpm/label@1/node_modules/label' },
  },
];

describe('the type check of a build', () => {
  let root: string;
  let main: string;
  const said: string[] = [];

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-worktree-types-'));
    root = await realpath(temporary);
    main = path.join(root, 'main');
    said.length = 0;
    ending.length = 0;
    vi.spyOn(process, 'once').mockImplementation((event, listener) => {
      if (String(event) === 'exit') ending.push(listener as () => void);
      return process;
    });
    for (const method of ['log', 'warn'] as const) {
      vi.spyOn(console, method).mockImplementation((line: string) => {
        said.push(line);
      });
    }
    await repository(main, APP);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  /** A new worktree of the repository, beside its main checkout. */
  function worktree(name: string): string {
    const directory = path.join(root, name);
    git(main, 'worktree', 'add', '--quiet', '-b', name, directory);
    return directory;
  }

  it('leaves that of a new worktree with what is different there', async () => {
    expect(build(main)).toStrictEqual({ looked: new Set(SOURCES), errors: [] });

    const agent = worktree('agent');
    await put(agent, { 'price.ts': "export const price: string = '1';\n" });
    const before = await recordOf(main);

    expect(build(agent)).toStrictEqual({
      looked: new Set(['cart.ts', 'price.ts']),
      errors: [NOT_A_NUMBER],
    });
    expect(said).toStrictEqual([startsFrom(main)]);

    // The record of the worktree is one of its own: writing it wrote nothing over there.
    await expect(recordOf(main)).resolves.toBe(before);
    await expect(recordOf(agent)).resolves.not.toBe(before);
  });

  it('starts from the record of the checkout that made one last, whichever it is', async () => {
    const [first, second, third] = [worktree('first'), worktree('second'), worktree('third')];
    await recordIn(main, 'of main', 3);
    await recordIn(first, 'of first', 1);
    begin(second);

    await expect(recordOf(second)).resolves.toBe('of first');

    // The second only took one: the main checkout has made another since the first did.
    await recordIn(main, 'of main again', 0.5);
    begin(third);

    await expect(recordOf(third)).resolves.toBe('of main again');
  });

  it('starts from the record of a checkout where another build has begun', () => {
    build(main);
    begin(main);

    expect(build(worktree('agent')).looked).toStrictEqual(new Set());
    expect(said).toStrictEqual([startsFrom(main)]);
  });

  it('has a record as old where it was taken as where it was made', async () => {
    await recordIn(main, 'of main', 3);
    const agent = worktree('agent');
    begin(agent);
    const [there, here] = await Promise.all(
      [main, agent].map((project) => stat(path.join(project, RECORD))),
    );

    expect(here?.mtime).toStrictEqual(there?.mtime);
  });

  it.each([
    ['did not say so', ALONE],
    ['checks no types as it builds', { ...SEEDED, typescript: { ignoreBuildErrors: true } }],
  ])('takes no record where the project %s', async (_, config) => {
    await recordIn(main, 'of main', 1);
    const agent = worktree('agent');
    begin(agent, config);

    expect(existsSync(path.join(agent, RECORD))).toBe(false);
    expect(said).toStrictEqual([]);
  });

  it('takes no record where the worktree has made one, or where there is none', async () => {
    const agent = worktree('agent');
    begin(agent);

    expect(existsSync(path.join(agent, RECORD))).toBe(false);

    await recordIn(main, 'of main', 1);
    await put(agent, { [RECORD]: 'its own' });
    end();
    begin(agent);

    await expect(recordOf(agent)).resolves.toBe('its own');
    expect(said).toStrictEqual([]);
  });

  it('starts from no record that is another than the one it was noted of', async () => {
    build(main);
    const whole = await recordOf(main);
    // As one is that a build is writing, or has written and been killed.
    await put(main, { [RECORD]: whole.slice(0, whole.length / 2) });

    expect(build(worktree('agent')).looked).toStrictEqual(new Set(SOURCES));
    expect(said).toStrictEqual([]);
    expect(build(main).looked).toStrictEqual(new Set(SOURCES));
  });

  it('starts from none that was written anew as it was taken', () => {
    build(main);
    vi.mocked(copyFileSync).mockImplementationOnce((_, to) => {
      writeFileSync(to, 'another');
    });

    expect(build(worktree('agent')).looked).toStrictEqual(new Set(SOURCES));
    expect(said).toStrictEqual([
      '@stayingupwind/adapter: this worktree checks the types of every file, as the check of another checkout could not be taken: Error: it is being made anew over there',
    ]);
  });

  it('has a worktree keep the record it took where the build that took it was killed', () => {
    build(main);
    const agent = worktree('agent');
    begin(agent);

    expect(build(agent).looked).toStrictEqual(new Set());
    expect(said).toStrictEqual([startsFrom(main)]);
  });

  it('does not fail the build where the record cannot be taken', async () => {
    await recordIn(main, 'of main', 1);
    const agent = worktree('agent');
    await writeFile(path.join(agent, '.next'), 'not a directory');
    begin(agent);

    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/this worktree checks the types of every file, .*ENOTDIR/u);
  });

  describe('where an import has come to lead to another file', () => {
    it.each(PLACES)(
      'finds the type error by $place in a new worktree',
      async ({ before, after }) => {
        const agent = worktree('agent');
        await put(main, before);
        await put(agent, { ...before, ...after });

        expect(build(main).errors).toStrictEqual([]);
        expect(build(agent).errors).toStrictEqual([NOT_A_NUMBER]);
        expect(said).toStrictEqual([]);
      },
    );

    it.each(PLACES)(
      'starts from the record of a checkout where $place is the same',
      async ({ before }) => {
        const agent = worktree('agent');
        await Promise.all([main, agent].map(async (checkout) => put(checkout, before)));
        build(main);

        expect(build(agent)).toStrictEqual({ looked: new Set(), errors: [] });
        expect(said).toStrictEqual([startsFrom(main)]);
      },
    );

    it.each(PLACES)(
      'finds the type error by $place in the same checkout',
      async ({ before, after }) => {
        await put(main, before);

        expect(build(main, ALONE).errors).toStrictEqual([]);
        expect(build(main, ALONE).looked).toStrictEqual(new Set());

        await put(main, after);

        expect(build(main, ALONE).errors).toStrictEqual([NOT_A_NUMBER]);
      },
    );

    it.each(PLACES)(
      'finds the type error by $place, changed as the types were checked',
      async ({ before, after }) => {
        await put(main, before);
        begin(main);

        expect(check(main).errors).toStrictEqual([]);

        await put(main, after);
        end();

        expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
      },
    );

    it('finds the type error where an alias was moved for a while as the types were checked', async () => {
      await put(main, ALIAS.after);
      begin(main);
      await put(main, ALIAS.before);

      expect(check(main).errors).toStrictEqual([]);

      await put(main, ALIAS.after);
      end();

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
    });

    it.each([
      {
        of: 'a `package.json`',
        before: {
          ...MANIFEST_LINK,
          'lib/unit.json': '->count.json',
          'packages/units/package.json': '->../../lib/unit.json',
        },
        after: { 'lib/unit.json': '->label.json' },
      },
      {
        of: 'a package',
        before: { ...linking('unit', '->../../../links/unit'), 'links/unit': '->../lib/count' },
        after: { 'links/unit': '->../lib/label' },
      },
      {
        of: 'a package in a scope',
        before: {
          ...linking('@shop/unit', '->../../../../links/unit'),
          'links/unit': '->../lib/count',
        },
        after: { 'links/unit': '->../lib/label' },
      },
    ])(
      'finds the type error where the link that the one of $of leads to was changed',
      async ({ before, after }) => {
        await put(main, before);
        begin(main);

        expect(check(main).errors).toStrictEqual([]);

        await put(main, after);
        end();

        expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
      },
    );

    it('finds the type error after a build that was killed once it had checked the types', async () => {
      const { 'package.json': own = '', ...files } = NO_PACKAGE.before;
      await put(main, { 'package.json': own });
      build(main);
      await put(main, files);
      begin(main);

      expect(check(main).errors).toStrictEqual([]);

      await put(main, NO_PACKAGE.after);

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
    });

    it('finds the type error after a build that did not say what its configuration was', async () => {
      await put(main, { ...ALIAS.before, ...ALIAS.after });

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);

      // As `next build` alone leaves a record: of the file as it is now, and an alias as it is not.
      const edited = `${BESIDE['units.ts']}// Edited.\n`;
      await put(main, { ...ALIAS.before, 'units.ts': edited });

      expect(check(main).errors).toStrictEqual([]);

      await put(main, ALIAS.after);

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
    });

    it('finds the type error after a second build that was refused for this one', async () => {
      await put(main, ALIAS.before);
      begin(main);

      expect(check(main).errors).toStrictEqual([]);

      const record = await recordOf(main);
      await put(main, ALIAS.after);
      begin(main);
      end();
      // Next.js has one build at a time in a directory. The first writes its record after that.
      await put(main, { [RECORD]: record });
      end();

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
    });

    it('finds the type error where this one wrote its record as a second was refused', async () => {
      await put(main, ALIAS.before);
      begin(main);

      expect(check(main).errors).toStrictEqual([]);

      const record = await recordOf(main);
      await put(main, ALIAS.after);
      begin(main);
      await put(main, { [RECORD]: record });
      end();
      end();

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
    });

    it('finds the type error where this one was killed after a second was refused', async () => {
      await put(main, ALIAS.before);
      begin(main);
      await put(main, { [LOCK]: '' });

      expect(check(main).errors).toStrictEqual([]);

      const record = await recordOf(main);
      await put(main, ALIAS.after);
      begin(main);
      await put(main, { [RECORD]: record });
      end();

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
    });

    it('starts from the record of a build that a second was refused for', async () => {
      begin(main);
      await put(main, { [LOCK]: '' });
      begin(main);

      expect(check(main).looked).toStrictEqual(new Set(SOURCES));

      end();
      end();
      await put(main, { [LOCK]: GONE });

      expect(build(main).looked).toStrictEqual(new Set());
    });

    it('finds the type error in a second build that waited for this one to end', async () => {
      await put(main, ALIAS.before);
      begin(main);

      expect(check(main).errors).toStrictEqual([]);

      const record = await recordOf(main);
      await put(main, ALIAS.after);
      begin(main);
      await put(main, { [RECORD]: record });
      ending.shift()?.();

      expect(check(main).errors).toStrictEqual([NOT_A_NUMBER]);

      end();

      expect(build(main).looked).toStrictEqual(new Set());
    });

    it('starts from the record of a build that found another type error', async () => {
      await put(main, { ...UNLINKED.before, 'price.ts': "export const price: string = '1';\n" });

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);

      await put(main, { 'price.ts': 'export const price: number = 1;\n' });

      expect(build(main)).toStrictEqual({ looked: new Set(['cart.ts', 'price.ts']), errors: [] });
    });

    it('rechecks when a package only came into existence during the build', async () => {
      begin(main);
      await put(main, UNLINKED.before);

      expect(check(main).errors).toStrictEqual([]);

      await put(main, UNLINKED.after);
      end();

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
      expect(build(main).looked).toStrictEqual(new Set());
    });

    it('starts from the first record where a tool put something in a `.cache` meanwhile', async () => {
      const cache = 'packages/units/node_modules/.cache';
      await put(main, { ...UNLINKED.before, [`${cache}/first`]: '' });
      begin(main);

      expect(check(main).errors).toStrictEqual([]);

      await put(main, { [`${cache}/second`]: '' });
      end();

      expect(build(main).looked).toStrictEqual(new Set());
    });

    it.each([
      { what: 'package', files: INSTALLED.before, file: 'node_modules/units/package.json' },
      {
        what: 'configuration',
        files: INSTALLED_CONFIGURATION,
        file: 'node_modules/@shop/config/next.json',
      },
    ])(
      'starts from the first record where another project was given the same $what meanwhile',
      async ({ files, file }) => {
        await put(main, files);
        begin(main);

        expect(check(main).errors).toStrictEqual([]);

        // As pnpm does it: every project has the file by a name of its own for one copy in the store.
        await hardLink(path.join(main, file), path.join(root, 'in-another-project'));
        end();

        expect(build(main).looked).toStrictEqual(new Set());
      },
    );

    it('finds the type error by a file that was written meanwhile and has its old time', async () => {
      const file = path.join(main, 'node_modules/units/package.json');
      await put(main, INSTALLED.before);
      const { atime, mtime } = await stat(file);
      begin(main);

      expect(check(main).errors).toStrictEqual([]);

      await put(main, INSTALLED.after);
      await utimes(file, atime, mtime);
      end();

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
    });

    it('finds the type error by a package that was put in the place of another meanwhile', async () => {
      const [packages, spare] = [path.join(main, 'packages'), path.join(main, 'spare')];
      // Known to the build as it begins, where the package in it is not.
      await put(main, { 'packages/first.ts': COUNT, 'units.ts': "import './packages/first';\n" });
      build(main);
      await put(main, { ...UNLINKED.before, ...UNLINKED.after });
      await rename(path.join(packages, 'units'), spare);
      await put(main, UNLINKED.before);
      begin(main);

      expect(check(main).errors).toStrictEqual([]);

      await rm(path.join(packages, 'units'), { recursive: true });
      await rename(spare, path.join(packages, 'units'));
      end();

      expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
    });

    it('includes a new, unlinked package in the record as soon as it is checked', async () => {
      const files = {
        'units.ts': "import './packages/units/src/count';\n",
        'packages/units/src/count.ts': COUNT,
        'packages/units/package.json': '{ "name": "units" }',
      };
      build(main);
      const agent = worktree('agent');
      await Promise.all([main, agent].map(async (checkout) => put(checkout, files)));

      expect(build(main).looked).toStrictEqual(new Set(['count.ts', 'units.ts']));
      expect(build(agent)).toStrictEqual({ looked: new Set(), errors: [] });
      expect(said).toStrictEqual([startsFrom(main)]);
    });

    it('takes the record of a checkout that says the same, and is not the last', async () => {
      const { before, after } = ALIAS;
      const [first, second] = [worktree('first'), worktree('second')];
      await put(main, before);
      await put(first, { ...before, ...after });
      await put(second, before);
      build(main);
      build(first);

      expect(build(second)).toStrictEqual({ looked: new Set(), errors: [] });
      expect(said).toStrictEqual([startsFrom(main)]);
    });
  });

  it('reads nothing as a build ends in which no type was checked', () => {
    build(main);
    begin(main);
    check(main);
    vi.mocked(readFileSync).mockClear();
    end();

    expect(readFileSync).not.toHaveBeenCalled();
  });

  it('starts from the first record of a repository with thousands of directories', async () => {
    const other = path.join(main, 'node_modules/.pnpm');
    for (let count = 0; count < MANY; count += 1) {
      mkdirSync(path.join(other, String(count)), { recursive: true });
    }
    await put(main, UNLINKED.before);

    expect(build(main).errors).toStrictEqual([]);
    expect(build(main).looked).toStrictEqual(new Set());
  });

  it('starts from the second record where every build makes a directory anew', async () => {
    const content = { 'content/index.ts': COUNT };
    await put(main, { ...content, 'units.ts': "import './content/index';\n" });
    const looked: number[] = [];
    for (let count = 0; count < 3; count += 1) {
      begin(main);
      await put(main, { content: GONE });
      await put(main, content);
      looked.push(check(main).looked.size);
      end();
    }

    expect(looked).toStrictEqual([SOURCES.length + 2, SOURCES.length + 2, 0]);
  });

  it('looks at what is new where a directory comes in that is no package', async () => {
    build(main, ALONE);
    await put(main, { 'units.ts': "import './units/count';\n", 'units/count.ts': COUNT });

    expect(build(main, ALONE).looked).toStrictEqual(new Set(['count.ts', 'units.ts']));
    expect(build(main, ALONE).looked).toStrictEqual(new Set());
  });

  it('starts from a record where the configuration differs in what leads no import', async () => {
    build(main);
    const agent = worktree('agent');
    await put(agent, {
      'package.json': '{ "name": "shop", "version": "2.0.0", "dependencies": { "zod": "^4" } }',
      'node_modules/.pnpm/zod@4.0.0/node_modules/zod/index.d.ts': 'export {};',
      'node_modules/zod': '->.pnpm/zod@4.0.0/node_modules/zod',
    });

    expect(build(agent)).toStrictEqual({ looked: new Set(), errors: [] });
    expect(said).toStrictEqual([startsFrom(main)]);
  });

  it('starts from no record that says nothing of its configuration', () => {
    const agent = worktree('agent');
    // As a build of Next.js alone leaves one, or of this adapter before it kept what that says.
    check(main);

    expect(build(agent).looked).toStrictEqual(new Set(SOURCES));
    expect(said).toStrictEqual([]);
    expect(build(main, ALONE).looked).toStrictEqual(new Set(SOURCES));
    expect(build(main, ALONE).looked).toStrictEqual(new Set());
  });

  it('starts from a record in a new worktree, which has nothing of what a build writes', async () => {
    const written = {
      '.next/package.json': '{ "type": "commonjs" }',
      '.next/types/routes.d.ts': 'export {};',
    };
    const files = { 'units.ts': "import './.next/types/routes';\n" };
    const agent = worktree('agent');
    await put(main, { ...files, ...written });
    await put(agent, files);
    build(main);

    expect(build(main).looked).toStrictEqual(new Set());

    build(agent);

    expect(said).toStrictEqual([startsFrom(main)]);
  });

  it('keeps a verified record when an installed manifest gains only a UTF-8 BOM', async () => {
    const file = path.join(main, 'node_modules/units/package.json');
    await put(main, INSTALLED.before);

    expect(build(main).errors).toStrictEqual([]);

    const original = await readFile(file, 'utf8');
    await writeFile(file, `\u{FEFF}${original}`);

    expect(build(main).looked).toStrictEqual(new Set());

    await put(main, INSTALLED.after);
    const changed = await readFile(file, 'utf8');
    await writeFile(file, `\u{FEFF}${changed}`);

    expect(build(main).errors).toStrictEqual([NOT_A_NUMBER]);
  });

  it('checks from scratch where the configuration cannot be read whole', async () => {
    build(main);
    await put(main, { 'tsconfig.json': tsconfig({}, { extends: '@shop/tsconfig' }) });
    const agent = worktree('agent');
    await put(agent, { 'tsconfig.json': tsconfig({}, { extends: '@shop/tsconfig' }) });

    expect(build(main).looked).toStrictEqual(new Set(SOURCES));
    expect(build(agent).looked).toStrictEqual(new Set(SOURCES));
    expect(said).toStrictEqual([]);
  });

  it.each([
    { release: '5.5 and before', text: '{ "program": { "fileNames": [] }, "version": "5.5.4" }' },
    { release: '5.6 and after', text: '{ "fileNames": [], "version": "5.6.3" }' },
  ])('reads the names in a record of TypeScript $release', async ({ text }) => {
    const files = { 'units/package.json': '{ "name": "units" }' };
    const named = text.replace('[]', '["../../units/units.ts"]');
    const [first, second] = [worktree('first'), worktree('second')];
    await Promise.all([main, first].map(async (checkout) => put(checkout, files)));
    await put(second, { 'units/package.json': '{ "name": "other" }' });
    begin(main);
    await put(main, { [RECORD]: named });
    end();
    begin(first);
    begin(second);

    await expect(recordOf(first)).resolves.toBe(named);
    expect(existsSync(path.join(second, RECORD))).toBe(false);
  });

  it('discards a record that does not say which files it is about', async () => {
    begin(main);
    await put(main, { [RECORD]: '{ "version": "99.0.0" }' });
    end();
    begin(main);
    const agent = worktree('agent');
    begin(agent);

    expect(existsSync(path.join(main, RECORD))).toBe(false);
    expect(existsSync(path.join(agent, RECORD))).toBe(false);
    expect(said).toStrictEqual([]);
  });
});
