import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { Node } from '@oxc-project/types';
import type { Plugin } from 'rolldown';
import { parseAst } from 'rolldown/parseAst';

import { BUNDLE_ROOT, type BuildPaths } from './build-paths.ts';
import { parseChunk } from './chunk-ast.ts';
import { jsLiteral } from './codegen.ts';
import { packageOf } from './dependencies.ts';
import { identifier, type NativeBindings, nativeBindings, stringOf, walk } from './native-ast.ts';
import {
  type Edit,
  edited,
  loadEdits,
  loaderOf,
  metaProperty,
  type ParsedModule,
} from './package-loads.ts';
import type { TracedFile } from './traced-files.ts';

/**
 * Where a package's modules are, in a Function that holds them all as one.
 *
 * A package the build leaves to the runtime — `serverExternalPackages`, and those Next.js lists
 * itself — is bundled from its own files, and what a module says of where it is was then said of the
 * bundle: tiktoken found no WebAssembly beside it (`path.join(__dirname, './tiktoken_bg.wasm')`), and
 * jsdom no style sheet. So a module that names its own place is told where it is in the project,
 * beneath `/bundle`, which is where the Function holds what the package reads from there
 * (`package-files.ts`): by `__dirname` and `__filename`, by `import.meta`'s `url`, `dirname` and
 * `filename`, and, of a module beside it, by `require.resolve('./worker.js')`.
 *
 * With it goes what else depends on where a module is: what it loads by a name put together as it
 * runs, or through a loader of its own (`package-loads.ts`).
 *
 * Next.js's own modules are left alone: the patches and the audit know them by their text.
 */

/** TypeScript's library, by one of its files. */
const LIBRARY_FILE = /(?:^|\/)node_modules\/typescript\/lib\/lib\.d\.ts$/u;

/**
 * Where the Function has a package's module be: at its path in the project, where the package's files
 * go as well. But for TypeScript's, which are beside its library, as `@typescript/vfs` looks for it:
 * declarations are held by the names a trace gives them (`package-links.ts`).
 */
export function packagePlaces(
  paths: BuildPaths,
  files: readonly TracedFile[],
): (file: string) => string | undefined {
  const libraries = new Map<string, string>();
  for (const { filePath, name } of files) {
    if (!LIBRARY_FILE.test(name)) continue;
    libraries.set(path.dirname(realpathSync(filePath)), path.posix.dirname(name));
  }
  return (file) => {
    const library = libraries.get(path.dirname(file));
    return library === undefined
      ? paths.runtimePackagePath(file)
      : path.posix.join(BUNDLE_ROOT, library, path.basename(file));
  };
}

/** What a module has in it to be parsed at all: a word for where it is, or a load no bundler follows. */
const NAMES_A_PLACE = [
  /__(?:dir|file)name|import\.meta|require\.resolve|createRequire/u,
  /require\(\s*[`"'][^`"']*(?:\$\{|["']\s*\+)/u,
  /(?:import|require)\([^"')`]*\)|eval\(["']require["']\)|module\.(?:parent|require)\b/u,
];

/** The names in `tree` that are a member's or a property's, and so refer to nothing. */
function memberNames(tree: readonly Node[]): ReadonlySet<Node> {
  const names = new Set<Node>();
  for (const node of tree) {
    if (node.type === 'MemberExpression' && !node.computed) {
      names.add(node.property);
    } else if (
      (node.type === 'Property' ||
        node.type === 'PropertyDefinition' ||
        node.type === 'MethodDefinition') &&
      !node.computed
    ) {
      names.add(node.key);
    }
  }
  return names;
}

/** `__dirname` and `__filename`, wherever the module declares and assigns neither. */
function ownNames({ tree, bindings }: ParsedModule, place: string): Edit[] {
  const values = new Map([
    ['__dirname', path.posix.dirname(place)],
    ['__filename', place],
  ]);
  const members = memberNames(tree);
  const shorthand = new Set<Node>(
    tree.flatMap((node) => (node.type === 'Property' && node.shorthand ? [node.value] : [])),
  );
  return tree.flatMap((node) => {
    if (node.type !== 'Identifier' || members.has(node)) return [];
    const { name, start, end } = node;
    const value = values.get(name);
    if (
      value === undefined ||
      bindings.lookup(node, name) !== undefined ||
      !bindings.unmodified(node, name, false)
    ) {
      return [];
    }
    const text = jsLiteral(value);
    return [{ start, end, text: shorthand.has(node) ? `${name}:${text}` : text }];
  });
}

/** `import.meta.url`, `import.meta.dirname` and `import.meta.filename`. */
function metaProperties({ tree }: ParsedModule, place: string): Edit[] {
  const values = new Map([
    ['dirname', path.posix.dirname(place)],
    ['filename', place],
    ['url', pathToFileURL(place, { windows: false }).href],
  ]);
  return tree.flatMap((node) => {
    const value = values.get(metaProperty(node) ?? '');
    return value === undefined
      ? []
      : [{ start: node.start, end: node.end, text: jsLiteral(value) }];
  });
}

/** The module `node` asks for the path of, where it is `require.resolve('…')`. */
function resolvedName(node: Node, bindings: NativeBindings): string | undefined {
  return node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    identifier(node.callee.property, 'resolve') &&
    node.arguments.length === 1 &&
    loaderOf(node.callee.object, bindings) !== undefined
    ? stringOf(node.arguments[0])
    : undefined;
}

/** A module's syntax tree: a CommonJS one's, which may return at its top level, where it is no other. */
function parsed(code: string): Node {
  try {
    return parseChunk(code);
  } catch {
    return parseAst(code, { lang: 'js', sourceType: 'commonjs' });
  }
}

/** Tells the modules of packages where they are: `placeOf` says it of a file, in the Function. */
export function packagePathsPlugin(placeOf: (file: string) => string | undefined): Plugin {
  return {
    name: 'upwind-package-paths',
    transform: {
      filter: { id: /[\\/]node_modules[\\/]/u, code: NAMES_A_PLACE, moduleType: ['js'] },
      async handler(code, id) {
        const own = packageOf(id) === 'next' ? undefined : placeOf(id);
        if (own === undefined) return null;
        const program = parsed(code);
        const module = { id, code, tree: walk(program), bindings: nativeBindings(program) };
        const edits = [
          ...ownNames(module, own),
          ...metaProperties(module, own),
          ...loadEdits(module),
        ];
        for (const node of module.tree) {
          const name = resolvedName(node, module.bindings);
          if (name === undefined) continue;
          // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
          const found = await this.resolve(name, id, { kind: 'require-call' });
          const place = found?.external === false ? placeOf(found.id) : undefined;
          if (place !== undefined) {
            edits.push({ start: node.start, end: node.end, text: jsLiteral(place) });
          }
        }
        return edits.length === 0 ? null : { code: edited(code, edits) };
      },
    },
  };
}
