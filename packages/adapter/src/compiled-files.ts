import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import type { Program } from '@oxc-project/types';
import { compareCodeUnits } from '@stayingupwind/core/util';
import {
  type OutputOptions,
  type Plugin,
  type PluginContext,
  rolldown,
  RolldownMagicString,
} from 'rolldown';

import type { Recalled } from './build-cache.ts';
import { countServerFile } from './build-notes.ts';
import { parseChunk } from './chunk-ast.ts';
import { jsLiteral } from './codegen.ts';
import { bundled, type DependencyInput } from './dependencies.ts';
import { type DynamicLoad, dynamicLoadsInChunk } from './dynamic-loads.ts';
import { forbiddenInChunks } from './forbidden-code.ts';
import { isUnder } from './fs.ts';
import type { BundleOptions, StandIns } from './kept-bundle.ts';
import type { Ask, Asked, KeptFile, KeptFiles, Reported, Resolution } from './kept-files.ts';
import type { PatchContext } from './patches/index.ts';
import { ROUTE_RUNTIME } from './route-runtimes.ts';
import { askerOf } from './server-files.ts';
import { namesDeclaration } from './stray-declarations.ts';
import { GLOBAL_NAME, throwingGlobals } from './throwing-globals.ts';

/**
 * The server files `next build` wrote, each compiled on its own, a few megabytes of them at a time.
 *
 * Rolldown holds the syntax tree of every module of a bundle until the bundle is written, and then
 * parses what it wrote once more, whole, to minify it. That is about eighty bytes of memory for each
 * byte of an application's code: a Function of 127 MiB took 11 GiB, on its way to being split or
 * refused for its size. Every route's code is in one Function until its size is known, so the largest
 * applications ran out of memory before there was a size to split or to refuse them by.
 *
 * Nothing about that code needs one bundle. What `next build` writes for the server is CommonJS: a
 * file's names are its own, and all it shares with the rest of the Function is what it requires. So
 * each such file is compiled by itself, by the same plugins and with the same options, into the text
 * the bundle would have wrapped in a function; and what the bundle is given in its place is a module
 * that calls that function, and requires for it what the file requires (`standInFor`). What is
 * required is still resolved, patched and bundled once for the whole Function, by that bundle. The
 * texts are put beside it as the module is written (`assembled`), and Rolldown never holds more of
 * them than it is compiling: the same Function takes 1.7 GiB, and one of 422 MiB takes 2.0.
 *
 * A file that cannot be compiled so — an ES module, one Rolldown gives a helper of its own, or one
 * that begins with a hashbang — is left to the bundle, as is one that does not compile: the bundle
 * then fails as it always did, with its own message.
 *
 * And being compiled by itself, a file is compiled once: what it came to is kept for the builds after
 * this one, which compile what has changed since (`kept-files.ts`).
 */

/**
 * How many bytes of the build's files are compiled at a time. The files of a batch are compiled in
 * parallel, and held together: with 64 MiB of code in batches of 4, 8 and 16 MiB, the adapter took
 * 6.9, 6.4 and 5.9 seconds, and 1.2, 1.3 and 1.8 GiB. A file larger than this is a batch by itself.
 * One of 36 MiB took 2.8 GiB, where Next.js had taken 5.1 to write it.
 */
const BATCH_MIB = 8;
const KIB = 1024;
export const BATCH_BYTES = BATCH_MIB * KIB * KIB;

/** The list the texts are in, by the place of each file (`FilesApart`), and what each is handed. */
const FILES = '__upwindFiles';
const REQUESTS = '__upwindRequests';

/** Says of a question that a plugin asks it, on its way to answer a file's request (`resolving`). */
const ANSWERING = 'upwind-answering';

/** What stands in a text for a module of the bundle, until the call that asks for it is written. */
const REQUEST_MARKER = '__upwind_request_';
const MARKED_REQUEST =
  /\b(?:require|import)\((?<quote>["'`])__upwind_request_(?<id>\d+)__\k<quote>\)/gu;

/** What the build's own files are, but for the runtimes that load them (`apartFrom`). */
const SERVER_FILE = /[/\\]server[/\\].+\.js$/u;
const RUNTIME_FILE = /(?:\[turbopack\]_runtime|[/\\]webpack(?:-api)?-runtime)\.js$/u;

/** A module of the bundle a file asks for, and whether by `require` or by `import()`. */
interface Request {
  readonly kind: 'import' | 'require';
  readonly specifier: string;
}

/** A file compiled on its own: its text, and what the bundle would have said of it. */
export interface CompiledFile {
  readonly file: string;
  /** The file as the body of a function of `exports`, `module` and what it asks the bundle for. */
  readonly code: string;
  /** Its map, where the bundle is written with one. */
  readonly map: string | undefined;
  readonly requests: readonly Request[];
  readonly input: DependencyInput;
  readonly dynamicLoads: readonly DynamicLoad[];
  readonly forbidden: readonly string[];
  /** Whether it names a declaration file (`namesDeclaration`). */
  readonly namesDeclarations: boolean;
  /** Every module it asked for, what the bundle provides and what is left to the runtime. */
  readonly asked: readonly Asked[];
  readonly reported: Reported;
  /**
   * Whether what a file is kept under is all that it was compiled from: not where a patch read more
   * of the build, or the analysis for native addons more of the disk, which the next build could not
   * tell is as it was.
   */
  readonly isWhole: boolean;
}

/** A file compiled on its own, after its place among those that may be (`FilesApart`). */
export type PlacedFile = readonly [place: number, compiled: CompiledFile];

/** A file waiting to be compiled, and who waits for it. */
interface Waiting {
  readonly file: string;
  readonly bytes: number;
  readonly answer: (compiled: CompiledFile | undefined) => void;
}

/** What the plugins of one bundle report of the files in it, which is a part of what it comes to. */
export interface Reports {
  of(file: string): Pick<CompiledFile, 'isWhole' | 'reported'>;
}

/** How the files are compiled: as the bundle they are taken out of is. */
export interface CompileOptions {
  /** The options of that bundle, each time with what its plugins report kept to itself. */
  readonly compiling: () => { readonly input: BundleOptions; readonly reports: Reports };
  readonly output: OutputOptions;
  /** The files as an earlier build compiled them. */
  readonly kept: KeptFiles;
}

/**
 * The files of the build that are compiled apart in a Function: each server chunk it may load, from
 * the file that holds its code (`PatchContext.copies`), and with webpack the entrypoints as well,
 * which hold their routes' own code. Turbopack's entrypoints hold none: each is a few calls of the
 * runtime.
 */
export function apartFrom(patch: PatchContext, entries: readonly string[]): string[] {
  const files = new Set(patch.chunks.map((chunk) => patch.copies?.get(chunk) ?? chunk));
  if (patch.bundler === 'webpack') for (const entry of entries) files.add(entry);
  return [...files]
    .filter((file) => SERVER_FILE.test(file) && !RUNTIME_FILE.test(file))
    .toSorted((a, b) => compareCodeUnits(a, b));
}

/** The build's directory as the bundler names what is in it: it reads through a symbolic link. */
async function realDirectory(distDir: string): Promise<string> {
  try {
    return await realpath(distDir);
  } catch {
    // No such directory: the files are named as they were given, and the bundler says what is missing.
    return distDir;
  }
}

/** One of the files compiled apart. */
interface FileApart {
  /** Its place among them, which is what it is called by in the module written. */
  readonly place: number;
  /** Its path in the build, the same wherever the build is. */
  readonly name: string;
}

/** The files of a Function compiled apart, as the bundle comes to load them. */
export class FilesApart implements StandIns {
  static async of(
    files: readonly string[],
    distDir: string,
    options: CompileOptions,
  ): Promise<FilesApart> {
    const real = await realDirectory(distDir);
    // A runtime of Next.js's is elsewhere, and named as the bundler names it already: by its whole
    // path where it is on another drive of Windows, to which none leads from here.
    const names = files.map((file) => path.relative(isUnder(distDir, file) ? distDir : real, file));
    return new FilesApart(
      new Map(names.map((name, place) => [path.resolve(real, name), { place, name }])),
      options,
    );
  }

  /** Each of them, by its path as the bundler has it. */
  readonly #files: ReadonlyMap<string, FileApart>;
  readonly #options: CompileOptions;
  readonly #compiled = new Map<number, CompiledFile>();
  /** Each that was asked for, which is looked up and compiled once. */
  readonly #asked = new Map<string, Promise<CompiledFile | undefined>>();
  /** What the bundle answered to a request of theirs. */
  readonly #answers = new Map<string, Promise<Resolution>>();
  readonly #queue: Waiting[] = [];
  /** What is being compiled before the bundle has asked for it. */
  readonly #begun = new Map<string, Promise<void>>();
  #working = false;

  private constructor(files: ReadonlyMap<string, FileApart>, options: CompileOptions) {
    this.#files = files;
    this.#options = options;
  }

  /** Asks the bundle for a module: once for all the files that are answered alike. */
  async #ask(
    context: Pick<PluginContext, 'resolve'>,
    { kind, specifier }: Parameters<Ask>[0],
    file: string,
  ): Promise<Resolution> {
    const question = JSON.stringify([kind, specifier, askerOf(file)]);
    const known = this.#answers.get(question);
    if (known !== undefined) return known;
    const answer = answerTo(context, { kind, specifier }, file);
    this.#answers.set(question, answer);
    return answer;
  }

  /** What a file compiles to: as an earlier build found it, or as this one does, and keeps it. */
  async #compiledFrom(
    file: string,
    { name, place }: FileApart,
    ask: Ask,
  ): Promise<CompiledFile | undefined> {
    await this.#begun.get(file);
    const { answer, keep } = await this.#options.kept.lookUp(file, name, ask);
    // Next.js's own runtimes are compiled so too, and are none of the build's files.
    if (!ROUTE_RUNTIME.test(file)) {
      countServerFile(name, answer === undefined ? 'compiled' : 'reused');
    }
    const compiled = answer === undefined ? await this.#compile(file) : asCompiled(file, answer);
    if (compiled === undefined) return undefined;
    if (answer === undefined && compiled.isWhole) keep?.(asKept(compiled));
    this.#compiled.set(place, compiled);
    return compiled;
  }

  async #compileAhead(files: readonly string[]): Promise<void> {
    const { kept } = this.#options;
    const missing = new Map<string, Recalled<KeptFile>['keep']>();
    for (const file of files) {
      const { answer, keep } = await kept.find(file, this.#files.get(file)?.name ?? '');
      if (answer === undefined) missing.set(file, keep);
    }
    if (missing.size === 0) return;
    // One that does not compile is left for the bundle to ask for, and to say what is wrong with it.
    const compiled = await compileEach([...missing.keys()], this.#options);
    for (const [file, own] of compiled) {
      const answer = asKept(own);
      kept.have(file, answer);
      if (own.isWhole) missing.get(file)?.(answer);
    }
  }

  async #compile(file: string): Promise<CompiledFile | undefined> {
    const { size } = await stat(file);
    const compiled = new Promise<CompiledFile | undefined>((resolve) => {
      this.#queue.push({ file, bytes: size, answer: resolve });
    });
    if (!this.#working) await this.#work();
    return compiled;
  }

  /**
   * Compiles what is waiting, a batch after another. The bundle asks for every chunk of the
   * runtime's table at once, so all but the first of them are waiting by the time that one is done.
   */
  async #work(): Promise<void> {
    this.#working = true;
    for (let batch = this.#nextBatch(); batch.length > 0; batch = this.#nextBatch()) {
      const files = batch.map(({ file }) => file);
      const compiled = await compileEach(files, this.#options);
      for (const { file, answer } of batch) answer(compiled.get(file));
    }
    this.#working = false;
  }

  /** The files that have waited longest, as many as a batch takes: one at least, however large. */
  #nextBatch(): Waiting[] {
    let bytes = 0;
    const end = this.#queue.findIndex((waiting, at) => {
      bytes += waiting.bytes;
      return at > 0 && bytes > BATCH_BYTES;
    });
    return this.#queue.splice(0, end === -1 ? this.#queue.length : end);
  }

  /**
   * Begins with these, which the bundle is expected to ask for, where no earlier build has kept them:
   * it asks for a file only once it has come to what requires it. They are compiled as in a build
   * before this one, and kept so, and nothing of a file that is never asked for is reported.
   */
  async startWith(files: readonly string[]): Promise<void> {
    const waiting = files.filter((file) => this.#files.has(file) && !this.#asked.has(file));
    const begun = this.#compileAhead(waiting);
    for (const file of waiting) this.#begun.set(file, begun);
    await begun;
  }

  has(file: string): boolean {
    return this.#files.has(file);
  }

  /**
   * The module that the bundle holds in place of a file; nothing where the bundle is to hold the file
   * itself. `context` is the bundle's, or that of one like it.
   */
  async textOf(file: string, context: Pick<PluginContext, 'resolve'>): Promise<string | undefined> {
    const own = this.#files.get(file);
    if (own === undefined) return undefined;
    const compiling =
      this.#asked.get(file) ??
      this.#compiledFrom(file, own, async (asked) => this.#ask(context, asked, file));
    this.#asked.set(file, compiling);
    const compiled = await compiling;
    return compiled === undefined ? undefined : standInFor(own.place, compiled.requests);
  }

  /** Those of the files that are among the modules of a bundle, in the order the module lists them. */
  among(modules: ReadonlySet<string>): PlacedFile[] {
    return [...this.#compiled]
      .filter(([, { file }]) => modules.has(file))
      .toSorted(([a], [b]) => a - b);
  }

  /**
   * The plugin that hands the bundle what stands in for each of the files. First among its plugins,
   * so that no other loads a file it will not hold: every one of them has it as it is compiled.
   */
  get plugin(): Plugin {
    const textOf = this.textOf.bind(this);
    return {
      name: 'upwind-files-apart',
      load: {
        filter: { id: [SERVER_FILE, ROUTE_RUNTIME] },
        async handler(id) {
          // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
          const code = await textOf(id, this);
          return code === undefined ? null : { code, moduleType: 'js' };
        },
      },
    };
  }
}

/** A file as it is kept, which is without what this build says of it: where it is. */
function asKept(compiled: CompiledFile): KeptFile {
  const { code, map, requests, input, dynamicLoads, forbidden, namesDeclarations } = compiled;
  return {
    code,
    map,
    requests,
    bytes: input.bytes,
    dynamicLoads: dynamicLoads.map(({ line, text, guarded }) => ({ line, text, guarded })),
    forbidden,
    namesDeclarations,
    asked: compiled.asked,
    reported: compiled.reported,
  };
}

function asCompiled(file: string, kept: KeptFile): CompiledFile {
  const { bytes, dynamicLoads, code, map, requests, forbidden, namesDeclarations } = kept;
  return {
    file,
    code,
    map,
    requests,
    input: { file, bytes },
    dynamicLoads: dynamicLoads.map((load) => ({ ...load, file })),
    forbidden,
    namesDeclarations,
    asked: kept.asked,
    reported: kept.reported,
    isWhole: true,
  };
}

/** What the bundle's answer to a request comes to, for the file that asked. */
function resolutionOf(
  resolved: { readonly id: string; readonly external: unknown } | null,
): Resolution {
  if (resolved === null) return 'nowhere';
  return resolved.external === false ? 'bundle' : `runtime:${resolved.id}`;
}

async function answerTo(
  context: Pick<PluginContext, 'resolve'>,
  { kind, specifier }: Parameters<Ask>[0],
  file: string,
): Promise<Resolution> {
  return resolutionOf(await context.resolve(specifier, file, { kind }));
}

/**
 * The module the bundle holds in place of the file at `place`: a call of the file's own text, handed
 * a function for each module it asks the bundle for. Written in the file's name, so each is resolved
 * as it was from the file, and called only where the file makes that request, as it would have been.
 * `this` is a CommonJS module's `exports`, in its text as well.
 */
function standInFor(place: number, requests: readonly Request[]): string {
  const asked = requests.map(({ kind, specifier }) => `()=>${kind}(${jsLiteral(specifier)})`);
  const handed = asked.length === 0 ? '' : `,[${asked.join(',')}]`;
  return `${FILES}[${String(place)}].call(exports,exports,module${handed});\n`;
}

/** Whether `code` is what the bundle holds in place of a file. */
export function isStandIn(code: string): boolean {
  return code.startsWith(`${FILES}[`);
}

/** The syntax of a file's text, which as a function's body may return, and by itself is no program. */
export function syntaxOf({ code }: Pick<CompiledFile, 'code'>): Program {
  return parseChunk(`(function(exports,module){${code}\n})();`);
}

/** The modules of the bundle the files of a batch ask for, by the marker each stands as. */
class Requests {
  readonly #ids = new Map<string, number>();
  readonly #requests: Request[] = [];
  /** What each file asks for, in the order its text does, whichever files it is compiled with. */
  readonly #ofFile = new Map<string, readonly Request[]>();
  /** Every request of each file, the ones the bundle does not provide among them. */
  readonly #asked = new Map<string, Map<string, Asked>>();
  /** The files that ask for a module in a way no call of a function can. */
  readonly #unsupported = new Set<string>();

  #marker(kind: Request['kind'], specifier: string): string {
    const key = JSON.stringify([kind, specifier]);
    let id = this.#ids.get(key);
    if (id === undefined) {
      id = this.#requests.length;
      this.#requests.push({ kind, specifier });
      this.#ids.set(key, id);
    }
    return `${REQUEST_MARKER}${String(id)}__`;
  }

  #note(file: string, asked: Asked): void {
    const ofFile = this.#asked.get(file) ?? new Map<string, Asked>();
    this.#asked.set(file, ofFile.set(JSON.stringify([asked.kind, asked.specifier]), asked));
  }

  /** What `file` asks the bundle for; nothing where it cannot ask for it from outside the bundle. */
  of(file: string): readonly Request[] | undefined {
    return this.#unsupported.has(file) ? undefined : (this.#ofFile.get(file) ?? []);
  }

  /** Every module `file` asked for, in an order of their own: they are resolved side by side. */
  askedBy(file: string): Asked[] {
    const asked = [...(this.#asked.get(file) ?? new Map<string, Asked>())];
    return asked.toSorted(([a], [b]) => compareCodeUnits(a, b)).map(([, each]) => each);
  }

  /**
   * Resolves what a file asks for as the bundle will, and marks what the bundle is to provide. What
   * is left to the Function's own resolver — a built-in, a module nobody installed — is left in the
   * file as it was asked for, and reported by the same plugins that report it to the bundle. An ES
   * module is not compiled apart: what it imports and exports is the bundle's to link.
   *
   * What a plugin asks on its way to an answer is no request of the file's, and is answered as it is
   * in the bundle. Marked as one, `next/package.json` was nowhere to look for `styled-jsx` from, and
   * an application pnpm had installed, where only Next.js sees it, was left without
   * (`styledJsxPlugin`).
   */
  get resolving(): Plugin {
    const marker = this.#marker.bind(this);
    const note = this.#note.bind(this);
    const unsupported = this.#unsupported;
    return {
      name: 'upwind-file-requests',
      moduleParsed({ id, inputFormat }) {
        if (inputFormat === 'es') unsupported.add(id);
      },
      async resolveId(source, importer, options) {
        const { kind, custom } = options;
        if (importer === undefined || custom?.[ANSWERING] === true) return null;
        if (kind !== 'require-call' && kind !== 'dynamic-import') {
          unsupported.add(importer);
          return { id: source, external: true };
        }
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        const resolved = await this.resolve(source, importer, {
          ...options,
          skipSelf: true,
          custom: { ...custom, [ANSWERING]: true },
        });
        note(importer, { kind, specifier: source, became: resolutionOf(resolved) });
        if (resolved?.external !== false) return null;
        return {
          id: marker(kind === 'dynamic-import' ? 'import' : 'require', source),
          external: true,
        };
      },
    };
  }

  /**
   * Writes each of those requests as a call of what the bundle hands the file (`standInFor`), before
   * the file is minified. One written with anything besides the module's name — `import()` with
   * options — is no such call.
   */
  get writing(): Plugin {
    return {
      name: 'upwind-file-requests-written',
      renderChunk: (code, chunk) => {
        const file = chunk.facadeModuleId;
        if (file === null || !code.includes(REQUEST_MARKER)) return null;
        const written = new RolldownMagicString(code);
        const places = new Map<Request, number>();
        let found = 0;
        for (const match of code.matchAll(MARKED_REQUEST)) {
          const request = this.#requests[Number(match.groups?.['id'])];
          if (request === undefined) continue;
          const place = places.get(request) ?? places.size;
          places.set(request, place);
          const end = match.index + match[0].length;
          written.overwrite(match.index, end, `${REQUESTS}[${String(place)}]()`);
          found += 1;
        }
        if (code.split(REQUEST_MARKER).length - 1 !== found) this.#unsupported.add(file);
        this.#ofFile.set(file, [...places.keys()]);
        return { code: written };
      },
    };
  }
}

/** `files` compiled as one batch: each that can be, by its path. */
async function compileFiles(
  files: readonly string[],
  options: CompileOptions,
): Promise<ReadonlyMap<string, CompiledFile>> {
  const { input, reports } = options.compiling();
  const requests = new Requests();
  await using bundle = await rolldown({
    ...input,
    input: Object.fromEntries(files.map((file, at) => [String(at), file])),
    plugins: [requests.resolving, ...input.plugins, requests.writing],
    transform: {
      ...input.transform,
      // Not injected, as it is into a module of the bundle: one binding is in scope of every text.
      inject: {},
      define: { ...input.transform?.define, ...throwingGlobals(GLOBAL_NAME) },
    },
  });
  const { output } = await bundle.generate({ ...options.output, entryFileNames: '[name].cjs' });
  const names = new Set(output.map(({ fileName }) => fileName));
  const compiled = new Map<string, CompiledFile>();
  for (const chunk of output) {
    if (chunk.type !== 'chunk' || chunk.facadeModuleId === null) continue;
    const file = chunk.facadeModuleId;
    const asked = requests.of(file);
    const [own, ...others] = Object.entries(chunk.modules);
    // Another module is a helper of Rolldown's, in the same chunk or, where two files need it, in one
    // of its own: the bundle has those too, and no text can reach them.
    const isWhole = others.length === 0 && chunk.imports.every((name) => !names.has(name));
    if (!isWhole || asked === undefined || own?.[0] !== file) continue;
    // Kept where a file is written by itself, and nothing a function's body may begin with.
    if (chunk.code.startsWith('#!')) continue;
    compiled.set(file, {
      file,
      code: chunk.code.trimEnd(),
      map: chunk.map?.toString(),
      requests: asked,
      input: bundled(file, own[1]),
      dynamicLoads: dynamicLoadsInChunk(chunk),
      forbidden: [...forbiddenInChunks([chunk]).keys()],
      namesDeclarations: namesDeclaration(chunk.code),
      asked: requests.askedBy(file),
      ...reports.of(file),
    });
  }
  return compiled;
}

/**
 * What the files of a batch compile to. Where one does not compile, it alone is left to the bundle,
 * which says what is wrong with it as it always has: the rest are compiled one by one, for which of
 * them it is, and so what the module is written as, not to depend on what waited with it.
 */
async function compileEach(
  files: readonly string[],
  options: CompileOptions,
): Promise<ReadonlyMap<string, CompiledFile>> {
  try {
    return await compileFiles(files, options);
  } catch {
    const compiled = new Map<string, CompiledFile>();
    if (files.length === 1) return compiled;
    for (const file of files) {
      const own = (await compileEach([file], options)).get(file);
      if (own !== undefined) compiled.set(file, own);
    }
    return compiled;
  }
}

/** A piece of the module as it is written, and the map of it, where it has one. */
export interface Piece {
  readonly text: string;
  readonly map?: string | undefined;
}

/**
 * The module as it is written: the texts, and after them the bundle that calls them, in a function of
 * its own. A text's free names are the Function's globals, and Rolldown, which never saw them, may
 * have given one to a binding at the top of the bundle; around that function, a text sees none of
 * those.
 *
 * In pieces, for whoever writes them: together they are the size of the application. The parentheses
 * around each text's function are the ones Rolldown puts around a module's: V8 then compiles the
 * function as it reads it, rather than reading it again when it is first called. That function ends
 * on a line of its own: Rolldown keeps a `// #__PURE__`, and a text may end in one.
 */
export function* assembled(compiled: readonly PlacedFile[], bundle: Piece): Generator<Piece> {
  if (compiled.length === 0) {
    yield bundle;
    return;
  }
  yield { text: `const ${GLOBAL_NAME}=globalThis,${FILES}=[` };
  let next = 0;
  for (const [place, { code, map, requests }] of compiled) {
    // An empty place for each file the bundle never asked for, or holds itself.
    const empty = ','.repeat(place - next);
    const parameters = requests.length === 0 ? 'exports,module' : `exports,module,${REQUESTS}`;
    yield { text: `${empty}(function(${parameters}){` };
    yield { text: code, map };
    yield { text: '\n}),' };
    next = place + 1;
  }
  yield { text: '];(()=>{' };
  yield bundle;
  yield { text: '})();\n' };
}
