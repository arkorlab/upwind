import { existsSync, globSync } from 'node:fs';
import path from 'node:path';

import type { CallExpression, Node } from '@oxc-project/types';
import type { Plugin } from 'rolldown';

import { parseChunk } from './chunk-ast.ts';
import { jsLiteral } from './codegen.ts';
import { type Edit, edited, replacedNames } from './module-edits.ts';
import { identifier, type NativeBindings, nativeBindings, stringOf, walk } from './native-ast.ts';

/**
 * The modules a package loads from beside itself in a way the bundler does not follow, as loads it
 * does:
 *
 * - by a name put together as it runs (`require(`../idl/${name}.js`)`, in jsdom), as a choice between
 *   the modules that fit, which is how Turbopack and webpack bundle the same load;
 * - by a name it keeps somewhere (`import(this.workerSrc)`, in pdf.js), as a choice between the modules
 *   it names;
 * - through a loader it makes for itself, as an ES module has to (`createRequire(import.meta.url)`), or
 *   has by another name, for a bundler to leave alone (`module.require`, `eval('require')`), and by a
 *   name it spells for the same reason (`require(String.fromCharCode(102, 115))`, in `@typescript/vfs`).
 *
 * A loader an ES module makes is left in Turbopack's chunks as well, of the packages it bundles,
 * wherever it is not made in just those words: PDFKit's allows for there being no URL
 * (`import.meta.url ?? '/'`).
 */

/** A module, by its file, with its syntax. */
export interface ParsedModule {
  readonly id: string;
  readonly code: string;
  readonly tree: readonly Node[];
  readonly bindings: NativeBindings;
  /** Told once something was looked for on disk beside the module, which another build may find. */
  readonly onInspected?: (() => void) | undefined;
}

/** What a loader the module calls `require` is called here: that name is the bundler's to follow. */
const MADE_REQUIRE = '__upwindMadeRequire';

/** Whether `callee` is the function of that name, whatever it is called on: `(0, url.pathToFileURL)`. */
function isNamed(callee: Node, name: string): boolean {
  const called = callee.type === 'SequenceExpression' ? callee.expressions.at(-1) : callee;
  return (
    identifier(called, name) ||
    (called?.type === 'MemberExpression' && !called.computed && identifier(called.property, name))
  );
}

/** Whether `callee` is `createRequire`, by the name `node:module` exports it under or the one it is imported as. */
function isCreateRequire(callee: Node, bindings: NativeBindings): boolean {
  if (isNamed(callee, 'createRequire')) return true;
  const binding = callee.type === 'Identifier' ? bindings.lookup(callee, callee.name) : undefined;
  return (
    binding?.type === 'ImportSpecifier' &&
    identifier(binding.imported, 'createRequire') &&
    ['module', 'node:module'].includes(bindings.importSource(binding) ?? '')
  );
}

/** The property of `import.meta` that `node` reads. */
export function metaProperty(node: Node | undefined): string | undefined {
  return node?.type === 'MemberExpression' &&
    !node.computed &&
    node.object.type === 'MetaProperty' &&
    identifier(node.object.meta, 'import') &&
    node.property.type === 'Identifier'
    ? node.property.name
    : undefined;
}

/** What a variable was given, where that is all it ever is. */
function valueOf(node: Node, bindings: NativeBindings): Node | undefined {
  if (node.type !== 'Identifier' || !bindings.unmodified(node, node.name, false)) return undefined;
  const binding = bindings.lookup(node, node.name);
  return binding?.type === 'VariableDeclarator' && identifier(binding.id, node.name)
    ? (binding.init ?? undefined)
    : undefined;
}

/** What says where the module is inside `node`, in the ways bundled packages write it. */
function placeWithin(node: Node, bindings: NativeBindings): Node | undefined {
  if (node.type === 'Identifier') return valueOf(node, bindings);
  // `import.meta.url ?? '/'`, and `typeof document === 'undefined' ? … : …`.
  if (node.type === 'LogicalExpression') return node.left;
  if (node.type === 'ConditionalExpression') return node.consequent;
  // `require('url').pathToFileURL(__filename).href`.
  if (node.type === 'MemberExpression') {
    return identifier(node.property, 'href') ? node.object : undefined;
  }
  return node.type === 'CallExpression' && isNamed(node.callee, 'pathToFileURL')
    ? node.arguments[0]
    : undefined;
}

/** Whether `node` is where the module is, as a path or a URL. */
function isOwnPlace(node: Node | undefined, bindings: NativeBindings): boolean {
  // A variable may be given what it was: `var place = place || …`.
  const seen = new Set<Node>();
  for (let at = node; at !== undefined && !seen.has(at); at = placeWithin(at, bindings)) {
    if (['filename', 'url'].includes(metaProperty(at) ?? '')) return true;
    if (identifier(at, '__filename')) return bindings.lookup(at, '__filename') === undefined;
    seen.add(at);
  }
  return false;
}

/** Whether `node` makes a loader that loads as the module itself does: from where the module is. */
export function makesOwnLoader(
  node: Node | undefined,
  bindings: NativeBindings,
): node is CallExpression {
  return (
    node?.type === 'CallExpression' &&
    isCreateRequire(node.callee, bindings) &&
    isOwnPlace(node.arguments[0], bindings)
  );
}

/** Whether `node` is what a CommonJS module is given by that name, and has not made its own. */
function isGiven(node: Node, name: 'module' | 'require', bindings: NativeBindings): boolean {
  return (
    identifier(node, name) &&
    bindings.lookup(node, name) === undefined &&
    bindings.unmodified(node, name, false)
  );
}

/** Whether `node` is the `require` a module is given, by a name no bundler looks for. */
function isHiddenLoader(node: Node, bindings: NativeBindings): boolean {
  if (node.type === 'MemberExpression') {
    const isRequire = !node.computed && identifier(node.property, 'require');
    return isRequire && isGiven(node.object, 'module', bindings);
  }
  return (
    node.type === 'CallExpression' &&
    identifier(node.callee, 'eval') &&
    stringOf(node.arguments[0]) === 'require'
  );
}

/** Which loader of the module's own `node` is: the `require` it is given, or one it makes or hides. */
export function loaderOf(node: Node, bindings: NativeBindings): 'given' | 'made' | undefined {
  // `(0, module.require)('util')`, as wasm-bindgen writes it.
  const loader = node.type === 'SequenceExpression' ? (node.expressions.at(-1) ?? node) : node;
  const isMade = [loader, valueOf(loader, bindings)].some(
    (each) =>
      each !== undefined && (makesOwnLoader(each, bindings) || isHiddenLoader(each, bindings)),
  );
  if (isMade) return 'made';
  return isGiven(loader, 'require', bindings) ? 'given' : undefined;
}

/** A name with one gap in it, which the code fills in as it runs: what comes before it, and after. */
function gapIn(node: Node | undefined): { before: string; after: string } | undefined {
  if (node?.type === 'TemplateLiteral') {
    const [before, after] = node.quasis;
    // Two pieces of text have the one gap between them.
    return before !== undefined && after !== undefined && node.quasis.length === 2
      ? { before: before.value.cooked ?? '', after: after.value.cooked ?? '' }
      : undefined;
  }
  if (node?.type !== 'BinaryExpression' || node.operator !== '+') return undefined;
  const end = stringOf(node.right);
  if (end !== undefined) {
    const start = gapIn(node.left);
    return start === undefined ? undefined : { before: start.before, after: start.after + end };
  }
  const before = stringOf(node.left);
  return before === undefined ? undefined : { before, after: '' };
}

const BESIDE = /^\.{1,2}\//u;
const MODULE_FILE = /\.(?:[cm]?js|json)$/u;

/** The name `node` spells by the codes of its characters, for a bundler not to see it. */
function spelledName(node: Node): string | undefined {
  if (
    node.type !== 'CallExpression' ||
    node.callee.type !== 'MemberExpression' ||
    !identifier(node.callee.object, 'String') ||
    !identifier(node.callee.property, 'fromCharCode')
  ) {
    return undefined;
  }
  const codes = node.arguments.flatMap((code) =>
    code.type === 'Literal' && typeof code.value === 'number' ? [code.value] : [],
  );
  return codes.length === node.arguments.length ? String.fromCodePoint(...codes) : undefined;
}

/** The modules a load may be of, each by what the load would name it. */
interface Choice {
  /** What the names are compared by: the whole of each, or its last part. */
  readonly by: 'id' | 'String(id).split("/").pop()';
  readonly modules: ReadonlyMap<string, readonly string[]>;
}

/** The modules a load with a gap in its name may be of. */
function modulesFitting(
  { id, onInspected }: ParsedModule,
  argument: Node | undefined,
): Choice | undefined {
  const gap = gapIn(argument);
  if (gap === undefined || !BESIDE.test(gap.before)) return undefined;
  onInspected?.();
  const names = globSync(`${gap.before}*${gap.after}`, { cwd: path.dirname(id) })
    .map((name) => name.split(path.sep).join('/'))
    .map((name) => (name.startsWith('.') ? name : `./${name}`))
    .filter((name) => MODULE_FILE.test(name))
    .toSorted((a, b) => a.localeCompare(b));
  // With its extension, and without where a `require` may leave it off.
  const named = names.map(
    (name) => [name, [...new Set([name, name.replace(/\.(?:js|json)$/u, '')])]] as const,
  );
  return { by: 'id', modules: new Map(named) };
}

/** The names `tree` loads a module by where it stands, which are no names it keeps. */
function namesLoaded(tree: readonly Node[]): ReadonlySet<Node> {
  return new Set(
    tree.flatMap((node) => {
      if ('source' in node && node.source !== null) return [node.source];
      return node.type === 'CallExpression' ? node.arguments.slice(0, 1) : [];
    }),
  );
}

/**
 * The modules a load may be of whose name is kept in a variable: those beside it that the module has
 * the names of. By the last part of the name, for an application that says where one is in full
 * (`GlobalWorkerOptions.workerSrc`).
 */
function modulesNamed(
  { id, tree, onInspected }: ParsedModule,
  argument: Node | undefined,
): Choice | undefined {
  if (argument?.type !== 'Identifier' && argument?.type !== 'MemberExpression') return undefined;
  const directory = path.dirname(id);
  const loaded = namesLoaded(tree);
  const kept = tree
    .filter((node) => !loaded.has(node))
    .flatMap((node) => stringOf(node) ?? [])
    .filter((name) => BESIDE.test(name) && MODULE_FILE.test(name));
  if (kept.length > 0) onInspected?.();
  const names = new Set(kept.filter((name) => existsSync(path.join(directory, name))));
  const modules = new Map([...names].map((name) => [name, [path.posix.basename(name)]] as const));
  return new Set([...modules.values()].flat()).size === names.size
    ? { by: 'String(id).split("/").pop()', modules }
    : undefined;
}

/** What a load of a module that is not there comes to, of the name `id`. */
const MISSING = `throw Object.assign(new Error("Cannot find module '"+id+"'"),{code:"MODULE_NOT_FOUND"})`;
/**
 * One of Node.js's own modules, by the name `id`: the Function has those. As `require` gives it, and as
 * `import()` does, with a name for each thing it exports and `default` for the whole.
 */
const BUILTIN = {
  require: 'const own=process.getBuiltinModule(id);if(own)return own;',
  import: 'const own=process.getBuiltinModule(id);if(own)return{...own,default:own};',
};

/** What loads whichever of the modules it is asked for, as `load` would any. */
function choiceOf({ by, modules }: Choice, load: 'import' | 'require'): string {
  const cases = [...modules].map(([module, names]) => {
    const labels = names.map((name) => `case ${jsLiteral(name)}:`).join('');
    return `${labels}return ${load}(${jsLiteral(module)});`;
  });
  // A name with a gap in it is a path; one kept in a variable may be any.
  const body = `switch(${by}){${cases.join('')}}${by === 'id' ? '' : BUILTIN[load]}${MISSING}`;
  return `(${load === 'import' ? 'async ' : ''}(id)=>{${body}})`;
}

/** A load of the module's own, as the bundler follows it: what goes ahead of the name it is given. */
function followed(module: ParsedModule, node: Node): Edit[] {
  const { start } = node;
  if (node.type === 'ImportExpression') {
    const choice = modulesNamed(module, node.source);
    return choice === undefined || choice.modules.size === 0
      ? []
      : [{ start, end: node.source.start, text: `${choiceOf(choice, 'import')}(` }];
  }
  const argument = node.type === 'CallExpression' ? node.arguments[0] : undefined;
  if (argument === undefined || node.type !== 'CallExpression') return [];
  const loader = loaderOf(node.callee, module.bindings);
  if (loader === undefined) return [];
  const { start: end } = argument;
  if (stringOf(argument) !== undefined) {
    return loader === 'made' ? [{ start, end, text: 'require(' }] : [];
  }
  const spelled = spelledName(argument);
  if (spelled !== undefined) {
    return [{ start, end: argument.end, text: `require(${jsLiteral(spelled)}` }];
  }
  const choice = modulesFitting(module, argument) ?? modulesNamed(module, argument);
  return choice === undefined || choice.modules.size === 0
    ? []
    : [{ start, end, text: `${choiceOf(choice, 'require')}(` }];
}

/**
 * What a module reads of the `module` it is given, as the bundler's has none of it: `parent`, by which
 * a package tells being loaded from being run, and `require`, which the WebAssembly of a Rust package
 * is handed to find `crypto` with.
 */
const OF_MODULE = new Map([
  ['parent', '({id:"."})'],
  ['require', `((id)=>{${BUILTIN.require}${MISSING}})`],
]);

function moduleRead(node: Node, bindings: NativeBindings): Edit[] {
  if (node.type !== 'MemberExpression' || node.computed || node.property.type !== 'Identifier')
    return [];
  const text = OF_MODULE.get(node.property.name);
  return text !== undefined && isGiven(node.object, 'module', bindings)
    ? [{ start: node.start, end: node.end, text }]
    : [];
}

/** Whether `node` names a loader the module made for itself, and called `require`. */
function isMadeRequire(node: Node, bindings: NativeBindings): boolean {
  if (!identifier(node, 'require')) return false;
  const binding = bindings.lookup(node, 'require');
  return (
    binding?.type === 'VariableDeclarator' &&
    identifier(binding.id, 'require') &&
    makesOwnLoader(binding.init ?? undefined, bindings)
  );
}

/** The loads of a package's module that the bundler would not follow, as ones it does. */
export function loadEdits(module: ParsedModule): Edit[] {
  const { tree, bindings } = module;
  const loads = tree.flatMap((node) => {
    if (node.type === 'MemberExpression') return moduleRead(node, bindings);
    if (node.type !== 'CallExpression' && node.type !== 'ImportExpression') return [];
    return [
      // A loader whose every call was made the bundler's is dropped, with the place it says.
      ...(makesOwnLoader(node, bindings)
        ? [{ start: node.start, end: node.start, text: '/* @__PURE__ */ ' }]
        : []),
      ...followed(module, node),
    ];
  });
  // Everywhere, since the module may hand it on as well (`export const load = require`).
  const made = replacedNames(tree, (reference) =>
    isMadeRequire(reference, bindings) ? MADE_REQUIRE : undefined,
  );
  return [...loads, ...made];
}

/**
 * The module whose URL `node` is, in a chunk of Turbopack's: it gives a module that asks for its own
 * an object, `{ get url() { return a.F("node_modules/pdfkit/js/pdfkit.node.mjs") } }`, with the path
 * from the root of the repository.
 */
function bundledPlace(node: Node | undefined, bindings: NativeBindings): string | undefined {
  const place = node?.type === 'LogicalExpression' ? node.left : node;
  if (place?.type !== 'MemberExpression' || !identifier(place.property, 'url')) return undefined;
  const meta = valueOf(place.object, bindings);
  if (meta?.type !== 'ObjectExpression') return undefined;
  const url = meta.properties.find(
    (property) => property.type === 'Property' && identifier(property.key, 'url'),
  );
  const strings = url === undefined ? [] : walk(url).flatMap((each) => stringOf(each) ?? []);
  return strings.find((each) => each.includes('node_modules/'));
}

/** The loads through a loader a bundled package made, of the modules beside it, as the bundler's. */
function bundledLoadEdits(module: ParsedModule, root: string): Edit[] {
  const { tree, bindings } = module;
  return tree.flatMap((node) => {
    const name = node.type === 'CallExpression' ? stringOf(node.arguments[0]) : undefined;
    if (node.type !== 'CallExpression' || name?.startsWith('.') !== true) return [];
    const loader = valueOf(node.callee, bindings);
    const place =
      loader?.type === 'CallExpression' && isNamed(loader.callee, 'createRequire')
        ? bundledPlace(loader.arguments[0], bindings)
        : undefined;
    if (place === undefined) return [];
    const file = path.resolve(root, path.dirname(place), name);
    return existsSync(file)
      ? [{ start: node.start, end: node.end, text: `require(${jsLiteral(file)})` }]
      : [];
  });
}

/** Has the bundler follow the loaders Turbopack left in the chunks of the packages it bundled. */
export function bundledLoadsPlugin(root: string, inspected?: Set<string>): Plugin {
  return {
    name: 'upwind-bundled-loads',
    transform: {
      filter: {
        id: { include: /[\\/]server[\\/]chunks[\\/]/u, exclude: /[\\/]node_modules[\\/]/u },
        code: /createRequire\b[\s\S]{1,20}\.url\b/u,
        moduleType: ['js'],
      },
      handler(code, id) {
        const program = parseChunk(code);
        const module = { id, code, tree: walk(program), bindings: nativeBindings(program) };
        // Even a missing file may appear by the next build. An edit embeds its absolute path.
        inspected?.add(id);
        const edits = bundledLoadEdits(module, root);
        return edits.length === 0 ? null : { code: edited(code, edits) };
      },
    },
  };
}
