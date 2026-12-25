import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { type EcmaScriptModule, type ParseResult, parseSync } from 'oxc-parser';
import { type Plugin, RolldownMagicString } from 'rolldown';

import { isNode, listOf, type Node, scopeOpenedBy } from './lexical-scope.ts';
import type { PackageFiles } from './package-files.ts';
import { type OwnLoad, ownLoadsIn } from './package-loads.ts';

/**
 * The code of a package that has data, told where the Function holds the package (`package-files.ts`):
 * its `__dirname` and `__filename`, `import.meta`'s names for them, and what it asks for by a name in
 * the text (`package-loads.ts`).
 */

/** What a module says of its own place, by each name it has for that. */
interface Said {
  readonly dirname: string;
  readonly filename: string;
  readonly url: string;
}

function saidOf(place: string): Said {
  return {
    dirname: path.posix.dirname(place),
    filename: place,
    url: pathToFileURL(place, { windows: false }).href,
  };
}

/** Of an `import.meta`, the name read off it, where that is one of a place. */
const OF_META = /\s*\.\s*(?<name>dirname|filename|url)\b/uy;

/** Each `import.meta.url`, and each of the like, replaced with what it is. */
function sayPlace(
  rewritten: RolldownMagicString,
  code: string,
  module: EcmaScriptModule,
  said: Said,
): boolean {
  let changed = false;
  for (const { end, start } of module.importMetas) {
    OF_META.lastIndex = end;
    const name = OF_META.exec(code)?.groups?.['name'] as keyof Said | undefined;
    if (name === undefined) continue;
    rewritten.overwrite(start, OF_META.lastIndex, JSON.stringify(said[name]));
    changed = true;
  }
  return changed;
}

/** The names the top level of a module binds, its imports among them. */
function boundAtTop(program: Node): ReadonlySet<string> {
  const bound = new Set(scopeOpenedBy(program)?.declared);
  for (const statement of listOf(program, 'body')) {
    if (!isNode(statement) || statement.type !== 'ImportDeclaration') continue;
    for (const specifier of listOf(statement, 'specifiers')) {
      const local = isNode(specifier) ? specifier['local'] : undefined;
      if (isNode(local)) bound.add(local['name'] as string);
    }
  }
  return bound;
}

/** CommonJS's names for a place, each given to a module that reads it and does not bind it itself. */
function placeDeclared(code: string, bound: ReadonlySet<string>, said: Said): string[] {
  const names = { __dirname: said.dirname, __filename: said.filename };
  return Object.entries(names)
    .filter(([name]) => code.includes(name) && !bound.has(name))
    .map(([name, value]) => `var ${name}=${JSON.stringify(value)};`);
}

/** What a package's module is told of what it asks for. */
export interface OwnPackage {
  /** Where the Function holds the module: `/bundle/node_modules/<name>/…`. */
  readonly place: string;
  /** The file the bundler resolves what the module names to; `undefined` where there is none. */
  readonly fileOf: (specifier: string) => Promise<string | undefined>;
  /** Where the Function holds a file, where that is in a package with data. */
  readonly placeOf: (file: string) => string | undefined;
  /** What to import to run a file: a module whose `load` does. */
  readonly loaderFor: (file: string) => string;
}

const RELATIVE = /^\.{1,2}\//u;

/**
 * What answers a load: the place of the file that is asked for; or what runs it, for one of the
 * package's own or the JSON of another package (`mdn-data`'s, which `css-tree` reads). Not another
 * package's code. One loaded this way is often one a program can do without — `pdfjs-dist` tries
 * `@napi-rs/canvas`, a native addon — and in the bundle it would be refused.
 */
async function answerTo(
  { kind, specifier }: OwnLoad,
  own: OwnPackage,
): Promise<string | undefined> {
  const file = await own.fileOf(specifier);
  if (file === undefined) return undefined;
  if (kind === 'resolve') return own.placeOf(file);
  return RELATIVE.test(specifier) || file.endsWith('.json') ? own.loaderFor(file) : undefined;
}

/**
 * Each load of a module's own answered: with the place of the file, or by the bundler, which follows a
 * plain `require` and has the file run where it is called. A module that has bound `require` itself, to
 * the one it made, is given the bundler's under another name; what that is imported by is returned.
 */
async function answerLoads(
  rewritten: RolldownMagicString,
  loads: readonly OwnLoad[],
  own: OwnPackage,
  binds: { readonly require: boolean; readonly imports: boolean },
): Promise<{ readonly imports: readonly string[]; readonly answered: boolean }> {
  const imports: string[] = [];
  let answered = false;
  for (const load of loads) {
    const { call, callee, kind } = load;
    const found = await answerTo(load, own);
    // An import cannot be written into a CommonJS module, and one that binds `require` is rare.
    if (found === undefined || (kind === 'require' && binds.require && !binds.imports)) continue;
    answered = true;
    if (kind === 'resolve') {
      rewritten.overwrite(call.start, call.end, JSON.stringify(found));
    } else if (binds.require) {
      const name = `__upwindLoad${String(imports.length)}`;
      imports.push(`import{load as ${name}}from${JSON.stringify(found)};`);
      rewritten.overwrite(callee.start, callee.end, name);
    } else {
      rewritten.overwrite(callee.start, callee.end, 'require');
    }
  }
  return { imports, answered };
}

/** Where the first statement may go: after the `#!` line and the directives, which must stay first. */
function afterDirectives(program: ParseResult['program']): number {
  const directives = program.body.filter(
    (statement) => 'directive' in statement && typeof statement.directive === 'string',
  );
  return directives.at(-1)?.end ?? program.hashbang?.end ?? 0;
}

/** The module `code` of a package, told where it is; `undefined` where it asks for nothing of that. */
export async function withOwnPlace(
  code: string,
  own: OwnPackage,
): Promise<RolldownMagicString | undefined> {
  const { program, module, errors } = parseSync('module.js', code, { lang: 'js' });
  if (errors.length > 0) return undefined;
  const said = saidOf(own.place);
  const tree = program as unknown as Node;
  const bound = boundAtTop(tree);
  const rewritten = new RolldownMagicString(code);
  const saysPlace = sayPlace(rewritten, code, module, said);
  const { loads, asked } = ownLoadsIn(tree, code);
  const { answered, imports } = await answerLoads(rewritten, loads, own, {
    require: bound.has('require'),
    imports: module.hasModuleSyntax,
  });
  // A loader asked whether it can resolve, where nothing is left of it but the question.
  const answers = answered ? asked : [];
  for (const { start, end } of answers) rewritten.overwrite(start, end, 'true');
  const first = [...imports, ...placeDeclared(code, bound, said)].join('');
  if (first !== '') rewritten.appendLeft(afterDirectives(program), `;${first}`);
  return saysPlace || answered || first !== '' ? rewritten : undefined;
}

/** The id of a module that stands for a `require` of one file. */
const LOADER = '\0upwind:load:';

/**
 * Tells the code of each package that has data where the Function holds the package, and has the
 * bundler follow what that code loads by a `require` of its own making.
 */
export function packagePlacePlugin(files: PackageFiles): Plugin {
  const loaders = new Map<string, string>();
  /** The id of the loader of `file`, by its name in its package: the same on any machine. */
  const loaderFor = (file: string): string => {
    const known = [...loaders].find(([, loaded]) => loaded === file)?.[0];
    if (known !== undefined) return known;
    const name = `${LOADER}${files.nameOf(file)}:`;
    // A second file of one name is another version's, of a package that has no place.
    const same = [...loaders.keys()].filter((id) => id.startsWith(name)).length;
    const id = `${name}${String(same)}`;
    loaders.set(id, file);
    return id;
  };
  return {
    name: 'upwind-package-place',
    resolveId: (source) => (source.startsWith(LOADER) ? source : null),
    load(id) {
      const file = loaders.get(id);
      return file === undefined
        ? null
        : { code: `export const load=()=>require(${JSON.stringify(file)});`, moduleType: 'js' };
    },
    transform: {
      filter: {
        id: /[/\\]node_modules[/\\]/u,
        code: /\b(?:__dirname|__filename|import\s*\.\s*meta|require\s*\.\s*resolve)\b/u,
      },
      async handler(code, id) {
        const place = files.placeOf(id);
        if (place === undefined) return null;
        const rewritten = await withOwnPlace(code, {
          place,
          fileOf: async (specifier) => {
            // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
            const found = await this.resolve(specifier, id, { kind: 'require-call' });
            return found?.external === false ? found.id : undefined;
          },
          placeOf: files.placeOf,
          loaderFor,
        });
        return rewritten === undefined ? null : { code: rewritten };
      },
    },
  };
}
