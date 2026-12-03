import { jsLiteral } from '../codegen.ts';
import { type Patch, Rewrite } from './types.ts';

/**
 * Turbopack's WebAssembly loader for the Node.js runtime reads the module off disk:
 *
 * ```js
 * function readWebAssemblyAsResponse(filePath) {
 *   const { createReadStream } = require('fs');
 *   const { Readable } = require('stream');
 *   const stream = createReadStream(resolve(__turbopack_runtime_root__, filePath));
 *   return new Response(Readable.toWeb(stream), { headers: { 'content-type': 'application/wasm' } });
 * }
 * async function compileModule(chunkPath) { return WebAssembly.compileStreaming(readWebAssemblyAsResponse(chunkPath)) }
 * async function instantiate(chunkPath, imports) { … WebAssembly.instantiateStreaming(…) … }
 * ```
 *
 * A Function has no such file, and compiling at request time is what this platform is trying not to
 * do: Cloudflare already compiled the module when the Function was uploaded. So the module's two
 * exports become reads of the module the Function carries, keyed by the very path Turbopack asks
 * for — the `.wasm` relative to the runtime root, which is `distDir`, the same form the chunk
 * table in `turbopack-runtime.ts` is keyed by.
 *
 * Only the export registration is rewritten, because it is the only part of the module whose
 * shape does not depend on how many places use it: the helper above is a named declaration when
 * both exports call it and an inlined anonymous expression when only one does, so a rewrite of
 * the helper's own text refused every build that imported a `.wasm` one way rather than both.
 * What is left of the loader is unreferenced — nothing exports it — and the bundler drops it.
 * From 16.5 the registration holds the two functions themselves rather than their names (see
 * `LOADER_ENTRY`), and replacing it replaces them with it.
 *
 * Unlike the other patches this one cannot name its file: Turbopack puts the loader in whichever
 * chunk first needed it, so it is found by `marker` instead. No one string of the loader's will do
 * for that. An application chunk may well carry any of them — a route that answers with a `.wasm`,
 * a module that exports something called `compileModule` — and none is rare enough on its own to
 * fail a customer's build over, or to rewrite a customer's module for. So what is asked about is
 * the module, as `loaderAt` says.
 */

const NAME = 'wasm-loader';
/** Every server chunk: the loader is a shared module, so it lands in one of them, never in an entry. */
const TARGET = /\/server\/chunks\/.*\.js$/u;

/** The `Content-Type` the loader gives the response it builds around the file it read. */
const READS_A_FILE = /"content-type":\s*"application\/wasm"/gu;
/** What only a module reading a `.wasm` off disk as a stream has, on top of the `Content-Type`. */
const FILE_READ_MARKS = ['createReadStream', '.toWeb('];
/**
 * `(e.w,r)`: the file's path resolved against Turbopack's runtime root, which the loader reads off
 * the module's own context (`__turbopack_runtime_root__`) — the context it requires its modules
 * through as well (`e.r(…)`). An application module that streams a `.wasm` of its own has the rest
 * of a file read, and no reason to know where Turbopack's runtime is.
 */
const RUNTIME_ROOT_RESOLVE = /\((?<context>[\w$]+)\.w,\s*[\w$]+\)/u;
/** What a module of a chunk ends with: its registration. One between two places parts modules. */
const REGISTRATION = '.s([';
/** How far from its file read the loader module's registration and functions may be. */
const LOADER_SPAN = 2048;

/**
 * `.s(["compileModule",0,r,"instantiate",0,a])`: how the loader module registers its exports, or
 * the one of them a build imports where it imports only one. From 16.4 every production build
 * mangles the names — `.s(["A",0,s,"P",0,t])` — and the module that imports the loader asks for
 * `A` rather than `compileModule`, so the names are kept and what changes is the function each one
 * registers.
 *
 * From 16.5 a build minifies each module on its own before it puts it in a chunk
 * (vercel/next.js#102520), and the minifier writes a function used in one place into that place.
 * So what each name registers is the function itself rather than a local declared ahead of it —
 * `.s(["A",0,async function(a){…compileStreaming(c)},"P",0,async function(a,c){…}])` — and where
 * a build imports one export only, the file read that function alone calls may be written into it
 * as well, which puts the read inside the registration rather than ahead of it. An entry's value
 * is read as either: a local, or a function written out, up to the brace that closes its body
 * (`closingOf`). Each is held to what the loader's are, and the whole registration, functions and
 * all, is what gets replaced.
 */
const LOADER_ENTRY = /"(?<name>[\w$]+)",0,/uy;
const LOADER_LOCAL = /[\w$]+/uy;
/**
 * `async function(a,c){`, or the arrow a minifier could as well write it as — `async(a,c)=>{`,
 * `async a=>{`: a function written into the registration, up to the brace its body opens with.
 * The loader's parameters are plain names; a function whose are not is not read.
 */
const LOADER_FUNCTIONS: readonly RegExp[] = [
  /(?:async\s+)?function\s*\((?<parameters>[\w$,\s]*)\)\s*\{/uy,
  /async\s*\((?<parameters>[\w$,\s]*)\)\s*=>\s*\{/uy,
  /async\s+(?<parameters>[\w$]+)\s*=>\s*\{/uy,
];
/** The bracket each opening one is closed by. */
const CLOSERS: ReadonlyMap<string, string> = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
]);

type LoaderRole = 'compileModule' | 'instantiate';

const REPLACEMENTS: Readonly<Record<LoaderRole, string>> = {
  compileModule: '__arkorWasmCompile',
  instantiate: '__arkorWasmInstantiate',
};

/** What each of the loader's functions takes: the path, and for `instantiate` the imports too. */
const ROLE_BY_ARITY: Readonly<Partial<Record<number, LoaderRole>>> = {
  1: 'compileModule',
  2: 'instantiate',
};

const STREAMING_CALL: Readonly<Record<LoaderRole, string>> = {
  compileModule: 'WebAssembly.compileStreaming(',
  instantiate: 'WebAssembly.instantiateStreaming(',
};

interface LoaderRegistration {
  readonly at: number;
  readonly text: string;
  readonly exports: readonly { readonly name: string; readonly role: LoaderRole }[];
}

/** What a registration's entry registers: a local's name, or a function written out. */
type EntryValue =
  | { readonly local: string }
  | { readonly parameters: number; readonly body: string };

/** A registration of one or two entries, from its `.s([` at `at` to just after its `])`. */
interface Registration {
  readonly at: number;
  readonly end: number;
  readonly entries: readonly { readonly name: string; readonly value: EntryValue }[];
}

/** An export name the loader's own source gave, which says which function it is. */
function isRole(name: string): name is LoaderRole {
  return Object.hasOwn(REPLACEMENTS, name);
}

/** How many names a parameter list holds. */
function parameterCount(list: string): number {
  return list.split(',').filter((parameter) => parameter.trim() !== '').length;
}

/**
 * The loader role of a function of `parameters` parameters whose text is `text`. `instantiate`
 * takes the imports as well as the path and calls `WebAssembly.instantiateStreaming`;
 * `compileModule` takes the path alone and calls `WebAssembly.compileStreaming`.
 */
function roleBy(parameters: number, text: string): LoaderRole | undefined {
  const role = ROLE_BY_ARITY[parameters];
  return role !== undefined && text.includes(STREAMING_CALL[role]) ? role : undefined;
}

/**
 * The loader role of the function `local` declares before `before`, if it declares one in the same
 * module: a local of one letter is everybody's, and the nearest `function s(` back from a
 * registration is another module's wherever a registration stands between the two.
 */
function roleOf(source: string, local: string, before: number): LoaderRole | undefined {
  const declaration = `function ${local}(`;
  const at = source.lastIndexOf(declaration, before);
  if (at === -1 || before - at > LOADER_SPAN || source.slice(at, before).includes(REGISTRATION)) {
    return undefined;
  }
  const open = at + declaration.length;
  const close = source.indexOf(')', open);
  if (close === -1 || close > before) {
    return undefined;
  }
  return roleBy(parameterCount(source.slice(open, close)), source.slice(close, before));
}

/**
 * The loader role of what an entry registers: the function its local declares in the module
 * (`roleOf`), or the function written out in the registration, read the same way off its own
 * parameters and its own body.
 */
function roleOfValue(source: string, value: EntryValue, at: number): LoaderRole | undefined {
  return 'local' in value ? roleOf(source, value.local, at) : roleBy(value.parameters, value.body);
}

/** `pattern`, a sticky one, matched where `at` is and nowhere else. */
function matchAt(pattern: RegExp, source: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(source);
}

/** Where the string literal whose quote is at `open` ends, if before `limit`. */
function stringEnd(source: string, open: number, limit: number): number | undefined {
  const quote = source.charAt(open);
  let index = open + 1;
  while (index < limit) {
    const char = source.charAt(index);
    if (char === quote) {
      return index;
    }
    // An escape is passed over whole, so an escaped quote does not end the string.
    index += char === '\\' ? 2 : 1;
  }
  return undefined;
}

/**
 * Where the bracket at `open` is closed, if before `limit`: brackets counted, and a string's text
 * passed over, escapes and all, so a `}` in one closes nothing. What a count could be wrong about
 * is not read through — a template literal, where the `}` of a `${…}` in its text closes what the
 * `${` opened, and a `/`, which may begin a regular expression holding any bracket — and neither is
 * a bracket closed by the wrong one. The loader's functions have none of these, and a function
 * that does is not taken for one of them.
 */
function closingOf(source: string, open: number, limit: number): number | undefined {
  const awaited: string[] = [];
  let index = open;
  while (index < limit) {
    const char = source.charAt(index);
    const closer = CLOSERS.get(char);
    if (char === '"' || char === "'") {
      const end = stringEnd(source, index, limit);
      if (end === undefined) {
        return undefined;
      }
      index = end;
    } else if (char === '`' || char === '/') {
      return undefined;
    } else if (closer !== undefined) {
      awaited.push(closer);
    } else if (char === ')' || char === ']' || char === '}') {
      if (awaited.pop() !== char) {
        return undefined;
      }
      if (awaited.length === 0) {
        return index;
      }
    }
    index += 1;
  }
  return undefined;
}

/** The value of the entry that starts at `at`, and where it ends, if it is one this reads. */
function valueAt(
  source: string,
  at: number,
  limit: number,
): { readonly value: EntryValue; readonly end: number } | undefined {
  const head = LOADER_FUNCTIONS.map((pattern) => matchAt(pattern, source, at)).find(
    (match) => match !== null,
  );
  if (head === undefined) {
    const local = matchAt(LOADER_LOCAL, source, at)?.[0];
    return local === undefined ? undefined : { value: { local }, end: at + local.length };
  }
  const list = head.groups?.['parameters'];
  const open = at + head[0].length - 1;
  const close = closingOf(source, open, limit);
  if (list === undefined || close === undefined) {
    return undefined;
  }
  return {
    value: { parameters: parameterCount(list), body: source.slice(open + 1, close) },
    end: close + 1,
  };
}

/**
 * The registration whose `.s([` is at `at`, where it is the loader's shape: one or two entries,
 * each a name and a local or a function written out, ended by `])` within `LOADER_SPAN` of where
 * it starts. Anything else is not read rather than guessed at: a third entry, a value of another
 * kind, a function this cannot find the end of — and a registration with another inside it, which
 * Turbopack does not write and which would overlap it where the two were spliced.
 */
function registrationAt(source: string, at: number): Registration | undefined {
  const limit = Math.min(source.length, at + LOADER_SPAN);
  const entries: { name: string; value: EntryValue }[] = [];
  let next = at + REGISTRATION.length;
  while (entries.length < 2) {
    const entry = matchAt(LOADER_ENTRY, source, next);
    const name = entry?.groups?.['name'];
    const found = entry === null ? undefined : valueAt(source, next + entry[0].length, limit);
    if (name === undefined || found === undefined) {
      return undefined;
    }
    entries.push({ name, value: found.value });
    next = source.startsWith(',', found.end) ? found.end + 1 : found.end;
    if (source.startsWith('])', next)) {
      const end = next + '])'.length;
      return end > limit || source.slice(at + REGISTRATION.length, end).includes(REGISTRATION)
        ? undefined
        : { at, end, entries };
    }
    if (next === found.end) {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The registration of the module the file read at `read` is in: the one it stands inside, where
 * the build wrote the read into the function it registers, and otherwise the first after it, which
 * is the one that ends its module.
 */
function registrationOf(source: string, read: number): Registration | undefined {
  const before = source.lastIndexOf(REGISTRATION, read);
  const around = before === -1 ? undefined : registrationAt(source, before);
  if (around !== undefined && around.end > read) {
    return around;
  }
  const at = source.indexOf(REGISTRATION, read);
  return at === -1 || at - read > LOADER_SPAN ? undefined : registrationAt(source, at);
}

/**
 * The loader's registration, where the file read at `read` is the loader's.
 *
 * Read off the module the read is in and nothing else in the chunk. The registration is the one
 * that ends that module (`registrationOf`). The rest of a file read is in that module too — ahead
 * of the registration, or from 16.5 inside it — with its path resolved against Turbopack's runtime
 * root (`RUNTIME_ROOT_RESOLVE`). The module is taken to start where the registration before it
 * closes, so that what another module writes out in its registration is not read as this one's
 * text; where that registration cannot be read through, where it starts, as it always was. And
 * each export the registration names is one of the loader's functions — by its name where the
 * build kept the name, and by what the function is where the build mangled it (`roleOfValue`).
 * Another module's export of the same name, or of a function of the same letter, belongs to a
 * module this never looks at, so it is never what gets rewritten.
 */
function loaderAt(source: string, read: number): LoaderRegistration | undefined {
  const registration = registrationOf(source, read);
  if (registration === undefined) {
    return undefined;
  }
  const { at, end } = registration;
  const previous = at === 0 ? -1 : source.lastIndexOf(REGISTRATION, at - 1);
  const previousClose =
    previous === -1 ? undefined : closingOf(source, previous + REGISTRATION.indexOf('('), at);
  const own = source.slice(
    previousClose === undefined ? Math.max(0, previous) : previousClose + 1,
    end,
  );
  if (FILE_READ_MARKS.some((mark) => !own.includes(mark))) {
    return undefined;
  }
  const context = RUNTIME_ROOT_RESOLVE.exec(own)?.groups?.['context'];
  if (context === undefined || !own.includes(`${context}.r(`)) {
    return undefined;
  }
  const exports: { name: string; role: LoaderRole }[] = [];
  for (const { name, value } of registration.entries) {
    const role = isRole(name) ? name : roleOfValue(source, value, at);
    if (role === undefined) {
      return undefined;
    }
    exports.push({ name, role });
  }
  // One export where a build imports one, which is a registration Turbopack writes as well as the
  // one with both; never the same function twice.
  if (new Set(exports.map((one) => one.role)).size !== exports.length) {
    return undefined;
  }
  return { at, text: source.slice(at, end), exports };
}

/** Each copy of the loader a chunk carries, in the order they stand in it. */
function loaderRegistrations(source: string): LoaderRegistration[] {
  const found = new Map<number, LoaderRegistration>();
  for (const read of source.matchAll(READS_A_FILE)) {
    const registration = loaderAt(source, read.index);
    if (registration !== undefined) {
      found.set(registration.at, registration);
    }
  }
  // By where each stands, for `apply` to splice from the last.
  return [...found.values()].toSorted((one, other) => one.at - other.at);
}

/**
 * `.s(["A",0,__arkorWasmCompile,"P",0,__arkorWasmInstantiate])`: the names kept, the functions
 * ours.
 */
function loaderExports(registration: LoaderRegistration): string {
  const entries = registration.exports.map((one) => `"${one.name}",0,${REPLACEMENTS[one.role]}`);
  return `.s([${entries.join(',')}])`;
}

/** `compileModule (A), instantiate (P)`: what each export is, and its name where it was mangled. */
function exportsNote(registration: LoaderRegistration): string {
  return registration.exports
    .map((one) => (one.name === one.role ? one.role : `${one.role} (${one.name})`))
    .join(', ');
}

function wasmTable(chunks: readonly { chunkPath: string; global: string }[]): string {
  const cases = chunks.map(
    (chunk) => `    case ${jsLiteral(chunk.chunkPath)}: found = globalThis.${chunk.global}; break;`,
  );
  return [
    '',
    'function __arkorWasmModule(chunkPath) {',
    '  let found;',
    '  switch (chunkPath) {',
    ...cases,
    '  }',
    '  if (found === undefined) {',
    "    throw new Error('@stayingupwind/adapter: no WebAssembly module for ' + chunkPath);",
    '  }',
    '  return found;',
    '}',
    '// eslint-disable-next-line @typescript-eslint/require-await -- the shape Turbopack compiled against',
    'async function __arkorWasmCompile(chunkPath) {',
    '  return __arkorWasmModule(chunkPath);',
    '}',
    '// `WebAssembly.instantiate` resolves with the instance alone when it is given a module, and',
    '// with `{ module, instance }` when it is given bytes — which is what the streaming call this',
    '// replaces was given. The loader wants the exports either way.',
    'async function __arkorWasmInstantiate(chunkPath, imports) {',
    '  const instance = await WebAssembly.instantiate(__arkorWasmModule(chunkPath), imports);',
    '  return instance.exports;',
    '}',
    '',
  ].join('\n');
}

export const wasmLoaderPatch: Patch = {
  name: NAME,
  target: TARGET,
  marker: (source) => loaderRegistrations(source).length > 0,
  // The chunk Turbopack put the loader in, which only a build has.
  reaches: ['build-output'],
  apply(source, file, ctx) {
    const registrations = loaderRegistrations(source);
    if (registrations.length === 0) {
      throw new Rewrite(NAME, file, source).fail(
        "expected the loader's exports 1 time(s), found 0",
      );
    }
    // Spliced where each was found rather than replaced by its text: a registration is a few
    // characters, and another module of the chunk may well spell the same. From the last, so each
    // splice leaves the ones before it where they were found.
    let contents = source;
    for (const registration of registrations.toReversed()) {
      const end = registration.at + registration.text.length;
      contents = `${contents.slice(0, registration.at)}${loaderExports(registration)}${contents.slice(end)}`;
    }
    // An empty table is not a failure: a Function may bundle the loader from a shared chunk while
    // none of its own entrypoints reaches WebAssembly, and then nothing ever asks it for one.
    const result = new Rewrite(NAME, file, contents, registrations.length).append(
      wasmTable(ctx.wasm),
    );
    return {
      contents: result.contents,
      edits: result.edits,
      notes: [
        `wasm table: ${ctx.wasm.length} entries; exports: ${registrations.map((registration) => exportsNote(registration)).join('; ')}`,
      ],
    };
  },
};

/**
 * The same loader, where 16.2 keeps it: inside the Turbopack runtime itself.
 *
 * Next.js 16.3 moved these two out into a module of their own — the one the patch above finds by
 * marker — and left the runtime exposing only the root they resolve against
 * (`contextPrototype.w = RUNTIME_ROOT`). In 16.2 the runtime carries them:
 *
 * ```js
 * function loadWebAssembly(chunkPath, _edgeModule, imports) {
 *   const resolved = path.resolve(RUNTIME_ROOT, chunkPath);
 *   return instantiateWebAssemblyFromPath(resolved, imports);
 * }
 * function loadWebAssemblyModule(chunkPath, _edgeModule) {
 *   const resolved = path.resolve(RUNTIME_ROOT, chunkPath);
 *   return compileWebAssemblyFromPath(resolved);
 * }
 * ```
 *
 * Different code in a different file, and the same two things: one compiles, one instantiates, and
 * both are handed the `.wasm` path relative to the runtime root — which is `distDir`, the form the
 * table is keyed by. So the bodies become calls into the same table, and the helpers they called
 * are left unreferenced for the bundler to drop.
 *
 * The two shapes cannot both be present, and each is found by what only it has: this one by the
 * runtime assigning a *function* to `contextPrototype.w`, the other by a module that reads a
 * `.wasm` off disk and registers the functions that compile and instantiate it.
 */
const RUNTIME_NAME = 'runtime-wasm-loader';
const RUNTIME_TARGET = /\[turbopack\]_runtime\.js$/u;
/** 16.2 assigns the loader here; 16.3 assigns `RUNTIME_ROOT`, which is not a thing to rewrite. */
const RUNTIME_LOADER = 'contextPrototype.w = loadWebAssembly;';
const RUNTIME_INSTANTIATE =
  /const resolved = path\.resolve\(RUNTIME_ROOT, chunkPath\);\s*return instantiateWebAssemblyFromPath\(resolved, imports\);/gu;
const RUNTIME_COMPILE =
  /const resolved = path\.resolve\(RUNTIME_ROOT, chunkPath\);\s*return compileWebAssemblyFromPath\(resolved\);/gu;
const RUNTIME_LEFTOVERS = [/WebAssemblyFromPath\(resolved/u];

export const runtimeWasmLoaderPatch: Patch = {
  name: RUNTIME_NAME,
  target: RUNTIME_TARGET,
  marker: (source) => source.includes(RUNTIME_LOADER),
  // The Turbopack runtime `next build` writes; a published package holds nothing for this.
  reaches: ['build-output'],
  apply(source, file, ctx) {
    const result = new Rewrite(RUNTIME_NAME, file, source)
      .replace(
        RUNTIME_INSTANTIATE,
        'return __arkorWasmInstantiate(chunkPath, imports);',
        1,
        "the runtime's WebAssembly instantiation",
      )
      .replace(
        RUNTIME_COMPILE,
        'return __arkorWasmCompile(chunkPath);',
        1,
        "the runtime's WebAssembly compilation",
      )
      .forbid(RUNTIME_LEFTOVERS, 'a WebAssembly read from a resolved path')
      .append(wasmTable(ctx.wasm));
    return {
      contents: result.contents,
      edits: result.edits,
      notes: [`wasm table: ${String(ctx.wasm.length)} entries`],
    };
  },
};
