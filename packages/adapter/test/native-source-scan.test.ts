import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { nativeLoadsPlugin } from '../src/native-loads.ts';
import { mayHoldNativeOperation } from '../src/native-source-scan.ts';

/**
 * Sources the analysis has something to say about: a native file loaded, a loader package, the
 * loader of `process` reached by name, through a member it cannot name or through another name,
 * and `worker_threads`. Each has to be handed to the analysis, however it is written.
 */
const ACTED_ON: readonly (readonly [string, string])[] = [
  ['a required native file', "module.exports = require('./addon.node');"],
  ['a required native file in double quotes', 'module.exports = require("./addon.node");'],
  ['a required native file in a template', 'module.exports = require(`./addon.node`);'],
  ['a native file after a line break', "module.exports = require(\n  './addon.node'\n);"],
  ['a native file after a comment', "module.exports = require(/* here */ './addon.node');"],
  ['a native file in parentheses', "module.exports = require(('./addon.node'));"],
  ['a native file after a line comment', "module.exports = require // here\n('./addon.node');"],
  [
    'a native file after a comment that reads as a call',
    "module.exports = require( // here(\n'./addon.node');",
  ],
  ['an imported native file', "import addon from './addon.node'; export default addon;"],
  ['a native file imported for effect', "import './addon.node';"],
  ['a dynamically imported native file', "export const addon = import('./addon.node');"],
  ['a native file imported deferred', "export const addon = () => import.defer('./addon.node');"],
  ['a native file imported as source', "export const addon = () => import.source('./addon.node');"],
  ['a deferred import over lines', "export const addon = () => import\n  .defer('./addon.node');"],
  ['a re-exported native file', "export * from './addon.node';"],
  ['the bindings loader', "module.exports = require('bindings')('addon');"],
  ['node-gyp-build', "module.exports = require('node-gyp-build')(__dirname);"],
  ['dlopen by name', "process.dlopen(module, require('node:path').join(__dirname, 'a'));"],
  ['dlopen through a computed member', 'export const load = (key) => process[key](module, key);'],
  ['dlopen through a spaced computed member', 'export const load = (k) => process [k](module, k);'],
  ['dlopen through a commented member', 'export const load = (k) => process/* */[k](module, k);'],
  ['dlopen through an optional member', 'export const load = (k) => process?.[k](module, k);'],
  ['process under another name', 'const host = process;\nexport const load = (k) => host[k]();'],
  ['process under another name, unterminated', 'var host = process\nhost[key]()'],
  ['process under another name, in a list', 'var host = process, other = 1; host[key]();'],
  ['process under another name, parenthesized', 'var host = (process); host[key]();'],
  ['process destructured', 'const { [key]: load } = process; load();'],
  ['process as a module', "const host = require('process'); host[key]();"],
  ['process as a prefixed module', "import host from 'node:process'; host[key]();"],
  ['worker_threads', "const { Worker } = require('worker_threads'); new Worker(__filename);"],
  ['worker_threads, prefixed', "import { Worker } from 'node:worker_threads'; new Worker('a');"],
  ['a name spelled with a hexadecimal escape', "module.exports = require('./addon.no\\x64e');"],
  ['a name spelled with a Unicode escape', "module.exports = require('./addon\\u002enode');"],
  ['a name spelled with a braced escape', "module.exports = require('./addon.\\u{6e}ode');"],
  ['a name spelled with an octal escape', "module.exports = require('./addon.nod\\145');"],
  [
    'a name with a letter escaped for nothing',
    String.raw`module.exports = require('./addon.no\de');`,
  ],
  ['process as a module, likewise', String.raw`const host = require('proce\ss'); host[key]();`],
  ['a string carried over a line separator', "module.exports = require('./addon.no\\\u{2028}de');"],
  // Far enough that a look back of a fixed length would begin inside the word, and read `turn`.
  [
    'a return far from what it returns',
    `export const load = (k) => { return${' '.repeat(60)}process[k]; };`,
  ],
  ['an identifier spelled with an escape', 'export const load = (k) => \\u0070rocess[k]();'],
  ['a string carried over a line', "module.exports = require('./addon.no\\\nde');"],
];

/**
 * Sources that mention the same words and hold nothing the analysis acts on. These are what most
 * of a server is made of, and the reason the words alone decide too little.
 */
const LEFT_ALONE: readonly (readonly [string, string])[] = [
  ['an environment read', 'export const mode = process.env.NODE_ENV;'],
  ['a version read that ends in .node', 'export const version = process.versions.node;'],
  ['a guarded read', "export const node = typeof process !== 'undefined' && process.versions;"],
  ['a minified guard', 'var a=typeof process<"u"&&process.release;'],
  ['a comparison', 'var env = (found = process == null ? void 0 : process.env) ?? {};'],
  ['a property called process', 'export const host = globalThis.process.env;'],
  ['a computed read of such a property', 'export const read = (k) => globalThis.process[k];'],
  ['a longer word', 'export const child_process = 1; export const processing = subprocess();'],
  ['a path that contains the word', 'load("next/dist/server/process-error-handlers.js");'],
  ['a message that contains the word', 'throw new Error("the process is not defined");'],
  ['a condition', 'export const read = (k) => (process ? 1 : 2) + k;'],
  ['a symbol named like a native file', 'export const key = Symbol.for("next.manifests.node");'],
  ['a call with a string that ends in .node', 'export const kind = describe("element.node");'],
  ['a DOM read', 'export const type = element.nodeType === 1 && parent.node;'],
  ['an escape that spells no name', 'export const bell = "\\x07\\u2028\\0\\n";'],
  ['a pattern full of classes', String.raw`export const word = /^\w+\s*\d+\.\S$/u.test(name);`],
  ['an escaped backslash before a u', 'export const text = "\\\\u0041";'],
  ['a pattern that escapes a dot', 'export const native = /\\.node$/u.test(name);'],
  ['a list of packages', 'export const names = ["bindings-loader", "worker_threads/promises"];'],
];

/**
 * Sources that hold nothing either, and are handed over all the same, because the text alone does
 * not show it. Only one shape is ruled out — a string that is the argument of a call to some other
 * name — and what merely resembles the rest costs a parse, never a missed load.
 */
const HANDED_OVER_ANYWAY: readonly (readonly [string, string])[] = [
  ['a file name that is not required', 'const file = "./addon.node"; export { file };'],
  ['a default parameter', 'export function read(host = process) { return host.env; }'],
  ['an arrow that returns it', 'export const host = () => process;'],
  ['a spread', 'export const copy = { ...process };'],
  ['an argument', 'export const host = read(process);'],
  ['a pattern that reads a member', 'export const found = /process[a-z]+/u.test(name);'],
  ['an assignment that is not a declaration', 'let host; host = process;'],
];

describe('the text marks of a native operation', () => {
  it.each(ACTED_ON)('hands %s to the analysis', (_name, source) => {
    expect(mayHoldNativeOperation(source)).toBe(true);
  });

  it.each(HANDED_OVER_ANYWAY)('hands %s over rather than guess', (_name, source) => {
    expect(mayHoldNativeOperation(source)).toBe(true);
  });

  it.each(LEFT_ALONE)('leaves %s alone', (_name, source) => {
    expect(mayHoldNativeOperation(source)).toBe(false);
  });
});

/** `process` as an expression, written every way a person or a compiler might. */
const WRITTEN: readonly string[] = [
  'process',
  '(process)',
  '((process))',
  '( process )',
  '/* a */ process',
  '/* a */process',
  '// a\n process',
  '// the\n process',
  '\n  process',
  '\r\nprocess',
  '\tprocess',
  'process /* a */',
  'process // a\n',
  '(process\n)',
  '(/* the */ process /* of */)',
];
const WRITTEN_IN_TYPESCRIPT: readonly string[] = [
  '(process as any)',
  '(process as NodeJS.Process)',
  '(process satisfies object)',
  '(process!)',
  'process!',
  '(<any>process)',
  '(process as unknown as Loader)',
  '((process as any) as Loader)',
  '(/* a */ process as any)',
];
/** The places the analysis follows it from. */
const USES: readonly ((process: string) => string)[] = [
  (process) => `const host = ${process};\nexport const load = (k) => host[k]();`,
  (process) => `var host = ${process}, other = 1;\nhost[key]();`,
  (process) => `const { [key]: load } = ${process};\nload();`,
  (process) => `const { env, [key]: load } = ${process};\nload();`,
  (process) => `export const load = (k) => ${process}[k](module, k);`,
  (process) => `export const load = (k) => { ${process} [k](module, k); };`,
  (process) => `export const load = (k) => ${process}?.[k](module, k);`,
];

/**
 * The scan decides which modules the analysis never sees, so it is held to the analysis itself:
 * whatever the analysis would rewrite or refuse, the scan must have handed to it. A source the
 * scan leaves alone and the analysis would have acted on is a native load that was not noticed.
 */
describe('the scan against the analysis it stands in front of', () => {
  let directory: string;
  let binary: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-native-scan-'));
    directory = await realpath(temporary);
    binary = path.join(directory, 'addon.node');
    // Never loaded: the analysis reads sources and only asks whether this file exists.
    await writeFile(binary, new Uint8Array([0, 1, 2]));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  /** What the plugin makes of a source, the scan in front of it: rewritten, refused, or left. */
  async function built(source: string, nodeTarget: boolean, extension = 'js'): Promise<string> {
    const entry = path.join(directory, `entry.${extension}`);
    await writeFile(entry, source);
    const { plugin } = nativeLoadsPlugin([{ id: '/native', assets: { entry, binary } }], {
      nodeTarget,
    });
    const transform = plugin.transform as (code: string, id: string) => Promise<unknown>;
    try {
      return (await transform(source, entry)) === null ? 'left' : 'rewritten';
    } catch {
      return 'refused';
    }
  }

  /**
   * What the analysis makes of it when nothing stands in front. The comment appended is a mark the
   * scan cannot rule out and the analysis does not read, so the source reaches the analysis
   * whatever the scan thinks of it.
   */
  async function analysed(source: string, nodeTarget: boolean, extension = 'js'): Promise<string> {
    return await built(`${source}\n/* dlopen */\n`, nodeTarget, extension);
  }

  it.each(LEFT_ALONE)(
    'leaves alone only what the analysis leaves alone: %s',
    async (_name, source) => {
      await expect(analysed(source, false)).resolves.toBe('left');
      await expect(analysed(source, true)).resolves.toBe('left');
    },
  );

  // Every way of writing `process` here, in every place it is used: whichever of them the analysis
  // acts on, the scan has to have handed over.
  it.each([
    ['js', WRITTEN],
    ['ts', [...WRITTEN, ...WRITTEN_IN_TYPESCRIPT]],
  ])('hands over every spelling the analysis acts on, in .%s', async (extension, spellings) => {
    const sources = spellings.flatMap((spelling) => USES.map((use) => use(spelling)));
    const outcomes = await Promise.all(
      sources.map(async (source) => {
        return {
          source,
          acted: (await analysed(source, false, extension)) !== 'left',
          handedOver: mayHoldNativeOperation(source),
        };
      }),
    );

    expect(outcomes.filter(({ acted }) => acted).length).toBeGreaterThan(sources.length / 2);
    expect(outcomes.filter(({ acted, handedOver }) => acted && !handedOver)).toStrictEqual([]);
  });

  // Lowering works out what an `enum` holds, and writes it where the member was read: the name is
  // in the code the analysis parses, and nowhere in the text the module was written in.
  it.each([
    ['an enum', 'ts', 'enum E { A = "./addon.no" + "de" }'],
    ['a constant enum', 'ts', 'const enum E { A = "./addon.no" + "de" }'],
    ['an enum member named by another', 'mts', 'enum E { B = "./addon.no", A = B + "de" }'],
    // eslint-disable-next-line no-template-curly-in-string -- the source under test is a template.
    ['an enum and a template', 'tsx', 'enum E { B = "no", A = `./addon.${B}de` }'],
  ])('sees a native file that lowering spells: %s', async (_name, extension, declared) => {
    const source = `${declared}\nexport const addon = require(E.A);`;

    await expect(built(source, false, extension)).resolves.toBe('rewritten');
    await expect(built(source, true, extension)).resolves.toBe('rewritten');
  });

  it('sees a native file spelled with an escape, where nothing else in the module is native', async () => {
    const source = String.raw`module.exports = require('./addon.n\x6fde');`;

    await expect(built(source, false)).resolves.toBe('rewritten');
    await expect(built(source, true)).resolves.toBe('rewritten');
  });

  it('refuses a marker the application spelled, where nothing else in the module is native', async () => {
    await expect(built('module.exports = __UPWIND_NATIVE_CAPABILITY__("0");', false)).resolves.toBe(
      'refused',
    );
  });

  it('is not vacuous: the analysis does act on sources the scan hands it', async () => {
    const outcomes = await Promise.all(
      ACTED_ON.map(async ([, source]) => await analysed(source, false)),
    );

    expect(outcomes.filter((outcome) => outcome !== 'left').length).toBeGreaterThan(10);
  });
});
