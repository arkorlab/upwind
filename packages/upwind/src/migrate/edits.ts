import { applyEdits, type FormattingOptions, modify } from 'jsonc-parser';
import { parseAst } from 'rolldown/parseAst';

import { CATALOG } from './locked.ts';
import type { ProjectFacts, ReadFile } from './project.ts';

/**
 * What `upwind migrate` would change, file by file — and only these files, and only these parts of
 * them: `upwind` and `@stayingupwind/adapter` at this CLI's version, the `dev` and `build` scripts,
 * the adapter in `next.config`, and the build's folders in `.gitignore`. The application's own code,
 * its other scripts and dependencies, its flags, comments and wrappers, and `vercel.json` are left
 * as they are.
 *
 * What cannot be changed safely is not changed: it is a manual step, with the line to write. A script
 * that still runs OpenNext is one, since where a deploy goes is the person's to change. Every edit is
 * planned from the file as it was read, and running the plan again on its own result plans nothing:
 * an edit that is there already is not made twice.
 */

export interface FileEdit {
  readonly file: string;
  /** The file as it was read; none where it is made. */
  readonly before: string | undefined;
  readonly after: string;
  /** What changes, in a line each. */
  readonly what: readonly string[];
}

export interface EditPlan {
  readonly edits: readonly FileEdit[];
  /** What the person has to do themselves, each with why. */
  readonly manual: readonly string[];
}

/** A dependency installed from somewhere other than the registry, by its specifier. */
const LOCAL_SPECIFIER = /^(?:workspace:|file:|link:|portal:|git[+:]|github:|https?:|npm:)/u;

/** The adapter as `next.config` names it, as `create-upwind` writes it. */
const ADAPTER = '@stayingupwind/adapter';

/** How a JSON file is written: what an edit of it keeps to, so that only the edit is a change. */
function formattingOf(text: string): FormattingOptions {
  const indent = /\n([\t ]+)"/u.exec(text)?.[1] ?? '  ';
  return {
    insertSpaces: !indent.startsWith('\t'),
    tabSize: indent.startsWith('\t') ? 1 : indent.length,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
  };
}

/** A script as `upwind` would run it, or why it cannot be rewritten safely. */
export function rewriteScript(
  kind: 'build' | 'dev',
  script: string,
): { readonly script: string } | { readonly manual: string } {
  const trimmed = script.trim();
  if (/^upwind\s+(?:dev|build)\b/u.test(trimmed)) {
    return { script };
  }
  const tokens = trimmed.split(/\s+/u);
  if (tokens[0] !== 'next' || tokens[1] !== kind) {
    return {
      manual: `the ${kind} script is \`${trimmed}\`, which runs more than \`next ${kind}\`: put \`upwind ${kind}\` where it runs \`next ${kind}\` yourself`,
    };
  }
  const rest = tokens.slice(2);
  const kept: string[] = [];
  // One directory at most, wherever it is among the options: a value an option takes is not one.
  let directory = false;
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index] ?? '';
    const valued = kind === 'dev' && /^(?:-p|--port|-H|--hostname)$/u.test(token);
    const inline = kind === 'dev' && /^(?:--port|--hostname)=\S+$/u.test(token);
    if (valued && rest[index + 1] !== undefined) {
      kept.push(token, rest[index + 1] ?? '');
      index += 1;
    } else if (inline) {
      kept.push(token);
    } else if (directory || token.startsWith('-')) {
      const turbopack = /^--turbo(?:pack)?$/u.test(token)
        ? '; upwind dev runs Turbopack, Next.js’s default, so leaving it out changes nothing'
        : '';
      return {
        manual: `the ${kind} script passes \`${token}\` to \`next ${kind}\`, which \`upwind ${kind}\` does not take: change \`${trimmed}\` yourself (\`upwind ${kind} --help\` lists what it takes)${turbopack}`,
      };
    } else {
      directory = true;
      kept.push(token);
    }
  }
  return { script: ['upwind', kind, ...kept].join(' ') };
}

/** The directory the build script builds, where it names one: `site`, of `next build site`. */
export function buildDirectory(script: string): string | undefined {
  const rewritten = rewriteScript('build', script);
  if ('manual' in rewritten) {
    return undefined;
  }
  // With options of upwind's own before it, a word may be the value of one.
  const named = /^upwind\s+build\s+(?:"([^"]+)"|'([^']+)'|([^\s"'-]\S*))$/u.exec(
    rewritten.script.trim(),
  );
  return named?.[1] ?? named?.[2] ?? named?.[3];
}

/** How the edits of `package.json` are collected: set a key, say what changed, leave a step. */
interface ManifestEditing {
  readonly set: (at: readonly string[], value: string) => void;
  readonly what: string[];
  readonly manual: string[];
}

/**
 * What a specifier that stays as it is leaves to do, if anything: a workspace's own copy, a file, a
 * link or a repository, which someone chose, and an entry of a catalog, whose version the
 * workspace's packages share and one written here would leave. Nothing for one that is pinned here.
 */
function keptSpecifier(
  name: string,
  current: string,
  version: string,
  catalog: ProjectFacts['catalog'],
): { readonly step?: string } | undefined {
  if (LOCAL_SPECIFIER.test(current)) {
    const other = name === ADAPTER ? 'upwind' : ADAPTER;
    return {
      step: `${name} is installed from \`${current}\`, which is left as it is: keep it at the same version as ${other}`,
    };
  }
  if (catalog === undefined || !current.startsWith(CATALOG)) {
    return undefined;
  }
  const given = name === ADAPTER ? catalog.adapter : catalog.upwind;
  return given === version
    ? {}
    : {
        step: `${name} is declared as \`${current}\`, which is left as it is: set ${name} to ${version} in that catalog, in ${catalog.file}, for every package that shares it`,
      };
}

/** The two packages at this version, where each is from the registry; one from elsewhere stays. */
function pinPackages(
  manifest: Readonly<Record<string, unknown>>,
  version: string,
  catalog: ProjectFacts['catalog'],
  editing: ManifestEditing,
): void {
  const listed = (list: string): Readonly<Record<string, unknown>> => {
    const value = manifest[list];
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  };
  for (const name of ['upwind', ADAPTER]) {
    // Where it is listed already, it stays in that list; otherwise it is a dev dependency.
    const list = listed('dependencies')[name] === undefined ? 'devDependencies' : 'dependencies';
    const current = listed(list)[name];
    if (current === version) {
      continue;
    }
    const kept =
      typeof current === 'string' ? keptSpecifier(name, current, version, catalog) : undefined;
    if (kept !== undefined) {
      editing.manual.push(...(kept.step === undefined ? [] : [kept.step]));
      continue;
    }
    editing.set([list, name], version);
    const change = typeof current === 'string' ? `${current} →` : 'added at';
    editing.what.push(`${name} ${change} ${version}`);
  }
}

/** The dev and build scripts, where each runs `next` alone; any other is a step. */
function rewriteScripts(scripts: Readonly<Record<string, string>>, editing: ManifestEditing): void {
  for (const kind of ['dev', 'build'] as const) {
    const current = scripts[kind];
    if (current === undefined) {
      editing.set(['scripts', kind], `upwind ${kind}`);
      editing.what.push(`scripts.${kind} added: upwind ${kind}`);
      continue;
    }
    const rewritten = rewriteScript(kind, current);
    if ('manual' in rewritten) {
      editing.manual.push(rewritten.manual);
    } else if (rewritten.script !== current) {
      editing.set(['scripts', kind], rewritten.script);
      editing.what.push(`scripts.${kind}: ${current} → ${rewritten.script}`);
    }
  }
}

/** OpenNext's CLI in a script: by its binary's name, or by its package's where `npx` runs it. */
const OPEN_NEXT_CLI = /\bopennextjs[-/]cloudflare\b/u;

/**
 * The step for the scripts that still run OpenNext, where there are any. `opennextjs-cloudflare build`
 * runs the app's own `build` script — `upwind build`, once that is rewritten — and packages what
 * Next.js wrote there into a Worker of its own. It exits 0, and nothing in that Worker publishes
 * upwind's storage, so a page that reads it answers 500: unsaid, `npm run deploy` puts that live.
 */
function openNextScripts(scripts: Readonly<Record<string, string>>, manual: string[]): void {
  const names = Object.keys(scripts)
    .filter((name) => OPEN_NEXT_CLI.test(scripts[name] ?? ''))
    // On one line: what follows a line break in a name would read as a step of its own.
    .map((name) => name.replaceAll(/\s+/gu, ' '));
  if (names.length > 0) {
    manual.push(
      `these scripts still run OpenNext, and make its Worker instead of upwind's: ${names.join(', ')}. Its build succeeds even once the app reads upwind's storage, and then every page that reads it answers 500 — before you run one, put \`upwind build && upwind preview\` where it previews and \`upwind deploy\` where it deploys`,
    );
  }
}

/** `package.json`: the two packages at this version, and the dev and build scripts. */
function manifestEdit(
  facts: ProjectFacts,
  version: string,
  manual: string[],
): FileEdit | undefined {
  const read = facts.packageJson;
  if (read === undefined) {
    return undefined;
  }
  const formatting = formattingOf(read.text);
  let text = read.text;
  const editing: ManifestEditing = {
    set: (at, value) => {
      text = applyEdits(text, modify(text, [...at], value, { formattingOptions: formatting }));
    },
    what: [],
    manual,
  };
  pinPackages(read.value, version, facts.catalog, editing);
  rewriteScripts(facts.scripts, editing);
  openNextScripts(facts.scripts, manual);
  if (editing.what.length === 0) {
    return undefined;
  }
  return { file: read.file, before: read.text, after: text, what: editing.what };
}

/** Whether `next.config` is read as an ES module. */
/** A line of an ES module's own syntax: an `import` or an `export` statement. */
const ESM_SYNTAX = /^(?:import|export)\s/mu;
/** What only CommonJS has: `module.exports`, `exports.x`, `require(`. */
const CJS_SYNTAX = /\bmodule\.exports\b|^exports\.|\brequire\(/mu;

/**
 * Whether the config is an ES module, as Node.js loads it: `.mjs` and `.ts` are, `.cjs` is not, and a
 * `.js` is where the package says `"type": "module"` — or where it does not say, and the file has an
 * `import` or `export` of its own, which Node.js then loads it as. One with both kinds of syntax is
 * neither for certain, and is left to the person.
 */
function moduleKindOf(facts: ProjectFacts, file: string, text: string): 'esm' | 'cjs' | 'unclear' {
  if (file.endsWith('.cjs')) {
    return 'cjs';
  }
  if (!file.endsWith('.js')) {
    return 'esm';
  }
  const type = facts.packageJson?.value['type'];
  if (type === 'module') {
    return 'esm';
  }
  if (type === 'commonjs') {
    return 'cjs';
  }
  const esmSyntax = ESM_SYNTAX.test(text);
  const cjsSyntax = CJS_SYNTAX.test(text);
  if (esmSyntax && cjsSyntax) {
    return 'unclear';
  }
  return esmSyntax ? 'esm' : 'cjs';
}

/** The module `createRequire` is imported from, as either name of it is written. */
const NODE_MODULE = new Set(['module', 'node:module']);

/** The parsed program of a config, as rolldown's parser gives it. */
type Program = ReturnType<typeof parseAst>;

/** A node of the program, looked at only by its `type` and its fields. */
interface AstNode {
  readonly type: string;
  readonly [field: string]: unknown;
}

function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
  );
}

/** A node's field; nothing where it is not a node. */
function field(node: unknown, name: string): unknown {
  return isAstNode(node) ? node[name] : undefined;
}

/**
 * The config parsed — as TypeScript or JavaScript, and as an ES module or CommonJS — and never run.
 * Nothing where it does not parse.
 */
function parsedConfig(
  file: string,
  text: string,
  kind: 'esm' | 'cjs' | 'unclear',
): Program | undefined {
  try {
    return parseAst(
      text,
      {
        lang: /\.[cm]?ts$/u.test(file) ? 'ts' : 'js',
        sourceType: kind === 'cjs' ? 'commonjs' : 'module',
      },
      file,
    );
  } catch {
    return undefined;
  }
}

/**
 * Whether the config imports `createRequire` from `node:module` under its own name, as it runs: an
 * import declaration of the module itself, parsed — not text that reads like one, in a string or a
 * comment — and of a value, not of a type alone.
 */
function importsCreateRequire(program: Program): boolean {
  return program.body.some((node) => {
    return (
      node.type === 'ImportDeclaration' &&
      node.importKind !== 'type' &&
      NODE_MODULE.has(node.source.value) &&
      node.specifiers.some((specifier) => {
        return (
          specifier.type === 'ImportSpecifier' &&
          specifier.importKind !== 'type' &&
          specifier.local.name === 'createRequire' &&
          // `createRequire`, or `'createRequire'` written as a string.
          (field(specifier.imported, 'name') ?? field(specifier.imported, 'value')) ===
            'createRequire'
        );
      })
    );
  });
}

/**
 * How an ES module config reaches `createRequire`: by the import it has, by one this adds where the
 * name is nowhere in it, and not at all where the name is there some other way — renamed, declared,
 * imported as a type, in a string or a comment — since an import beside it could clash with it, or a
 * call could reach another, or none.
 */
function createRequireIn(program: Program, text: string): 'imported' | 'add' | 'unclear' {
  if (importsCreateRequire(program)) {
    return 'imported';
  }
  return /\bcreateRequire\b/u.test(text) ? 'unclear' : 'add';
}

/** What only types a value or groups it, around the value itself: `(x)`, `x as T`, `x satisfies T`, `x!`. */
const WRAPPERS = new Set([
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
]);

function unwrapped(value: unknown): unknown {
  let at = value;
  while (isAstNode(at) && WRAPPERS.has(at.type)) {
    at = at['expression'];
  }
  return at;
}

/** `module.exports = …`. */
function isModuleExports(expression: unknown): boolean {
  const target = field(expression, 'left');
  return (
    field(expression, 'type') === 'AssignmentExpression' &&
    field(field(target, 'object'), 'name') === 'module' &&
    field(field(target, 'property'), 'name') === 'exports'
  );
}

/** What a name is declared as by a `const` at the top of the program — never one a function scopes. */
function constantAt(program: Program, name: unknown): unknown {
  for (const statement of program.body) {
    const declaration =
      statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type === 'VariableDeclaration' && declaration.kind === 'const') {
      const found = declaration.declarations.find(
        (declarator) => field(declarator.id, 'name') === name,
      );
      if (found !== undefined) {
        return found.init;
      }
    }
  }
  return undefined;
}

/**
 * The object the config exports, from the top of the program alone: the one `export default …` or
 * `module.exports = …` there is, an object itself or a `const` declared there as one. Nothing where it
 * is not that plain — two exports, a config a function wraps or makes, a name declared with `let` —
 * since a line added to another object would do nothing, or reach a binding of another scope.
 */
function exportedObject(program: Program): AstNode | undefined {
  const exported = program.body.flatMap((statement) => {
    if (statement.type === 'ExportDefaultDeclaration') {
      return [statement.declaration];
    }
    return statement.type === 'ExpressionStatement' && isModuleExports(statement.expression)
      ? [field(statement.expression, 'right')]
      : [];
  });
  const value = unwrapped(exported.length === 1 ? exported[0] : undefined);
  const object =
    field(value, 'type') === 'Identifier'
      ? unwrapped(constantAt(program, field(value, 'name')))
      : value;
  return isAstNode(object) && object.type === 'ObjectExpression' ? object : undefined;
}

/** How a text ends its lines: as its first one does. */
function lineEndOf(text: string): '\n' | '\r\n' {
  return /\r?\n/u.exec(text)?.[0] === '\r\n' ? '\r\n' : '\n';
}

/**
 * The text with `line` first in the object: on a line of its own after the one its `{` opens, where
 * nothing follows the brace there, or between the braces of an empty one. Nothing for an object with
 * its settings on that same line, which a line added to would leave oddly shaped.
 */
function withLineIn(text: string, object: AstNode, line: string): string | undefined {
  const { start, end } = object;
  if (typeof start !== 'number' || typeof end !== 'number' || text[start] !== '{') {
    return undefined;
  }
  const eol = lineEndOf(text);
  const inside = text.slice(start + 1, end - 1);
  if (inside.trim() === '') {
    return `${text.slice(0, start)}{${eol}  ${line}${eol}}${text.slice(end)}`;
  }
  const opening = /^[\t ]*\r?\n/u.exec(inside)?.[0];
  if (opening === undefined) {
    return undefined;
  }
  const at = start + 1 + opening.length;
  const indent = /^[\t ]+/u.exec(text.slice(at))?.[0] ?? '  ';
  return `${text.slice(0, at)}${indent}${line}${eol}${text.slice(at)}`;
}

/**
 * Whether the config's object spreads another into itself — `...baseConfig` — which could name an
 * adapter of its own, after the line this adds, and so in its place.
 */
function spreadsAnother(object: AstNode): boolean {
  const properties = object['properties'];
  return (
    Array.isArray(properties) &&
    properties.some((property) => field(property, 'type') === 'SpreadElement')
  );
}

/** `next.config`: the adapter named, where the config's object can be found and Vercel does not build it. */
function nextConfigEdit(facts: ProjectFacts, manual: string[]): FileEdit | undefined {
  const read: ReadFile | undefined = facts.nextConfig;
  // Vercel sets VERCEL on every build of its own, which an adapter named there would take over. A
  // project deployed to it may say so nowhere in its files.
  const line = (module: boolean): string => {
    const resolved = module
      ? `createRequire(import.meta.url).resolve('${ADAPTER}')`
      : `require.resolve('${ADAPTER}')`;
    return `...(process.env.VERCEL ? {} : { adapterPath: ${resolved} }),`;
  };
  if (read === undefined) {
    manual.push(
      `there is no next.config: \`upwind build\` names the adapter itself; for a plain \`next build\` to write the same bundle, add a next.config.ts with \`${line(true)}\` (create-upwind's template has one)`,
    );
    return undefined;
  }
  if (read.text.includes('adapterPath')) {
    if (!read.text.includes(ADAPTER)) {
      manual.push(
        `${read.file} names an adapter already, and not upwind's: \`upwind build\` names its own; leave it if another host builds with it`,
      );
    }
    return undefined;
  }
  if (facts.vercel.config || facts.vercel.linked) {
    manual.push(
      `${read.file} is left without the adapter: Vercel builds with a plain \`next build\`, which would then write upwind's bundle — \`upwind build\` names the adapter itself, and names none on Vercel`,
    );
    return undefined;
  }
  const kind = moduleKindOf(facts, read.file, read.text);
  const module = kind !== 'cjs';
  const program = parsedConfig(read.file, read.text, kind);
  const object = program === undefined ? undefined : exportedObject(program);
  const edited = object === undefined ? undefined : withLineIn(read.text, object, line(module));
  const reach = program !== undefined && module ? createRequireIn(program, read.text) : 'imported';
  const withImport = module ? ", with `import { createRequire } from 'node:module';`" : '';
  if (object === undefined || edited === undefined || reach === 'unclear' || kind === 'unclear') {
    manual.push(
      `${read.file} has no one object this can add to safely: add \`${line(module)}\` to the config it exports${withImport}`,
    );
    return undefined;
  }
  if (spreadsAnother(object)) {
    manual.push(
      `${read.file} spreads another object into the config it exports, whose own adapterPath would win over one added first: add \`${line(module)}\` after the spread${withImport}`,
    );
    return undefined;
  }
  const eol = lineEndOf(read.text);
  const apart = edited.startsWith('import') ? '' : eol;
  const after =
    reach === 'add'
      ? `import { createRequire } from 'node:module';${eol}${apart}${edited}`
      : edited;
  return {
    file: read.file,
    before: read.text,
    after,
    what: [
      `adapterPath names ${ADAPTER}, so a plain \`next build\` writes the same bundle — but on Vercel, whose builds stay its own`,
    ],
  };
}

/** What a build writes that a repository does not keep, as create-upwind's `.gitignore` ignores it. */
const IGNORED: readonly { readonly entry: string; readonly comment: string }[] = [
  { entry: '/.arkor/', comment: '# the deployment bundle a build writes' },
  { entry: '/.upwind/', comment: "# this machine's own copy of the project's storage" },
];

/** `.gitignore`: the deployment bundle and the local storage a build writes, where not ignored. */
function gitignoreEdit(facts: ProjectFacts): FileEdit | undefined {
  const text = facts.gitignore?.text ?? '';
  const lines = new Set(text.split(/\r?\n/u).map((at) => at.trim().replaceAll('/', '')));
  const missing = IGNORED.filter(({ entry }) => !lines.has(entry.replaceAll('/', '')));
  if (missing.length === 0) {
    return undefined;
  }
  const eol = lineEndOf(text);
  const added = missing.map(({ entry, comment }) => `${comment}${eol}${entry}`).join(eol);
  // A blank line between what was there and what is added; a newline first where it had none.
  let lead = '';
  if (text !== '') {
    lead = text.endsWith('\n') ? eol : `${eol}${eol}`;
  }
  return {
    file: '.gitignore',
    before: facts.gitignore?.text,
    after: `${text}${lead}${added}${eol}`,
    what: missing.map(({ entry }) => `${entry} ignored`),
  };
}

/** Every edit `upwind migrate` would make, and what it leaves to the person. */
export function planEdits(facts: ProjectFacts, version: string): EditPlan {
  const manual: string[] = [];
  const edits = [
    manifestEdit(facts, version, manual),
    nextConfigEdit(facts, manual),
    gitignoreEdit(facts),
  ].filter((edit): edit is FileEdit => edit !== undefined);
  return { edits, manual };
}

/** How long a common run of lines is from each pair of places on: a longest common subsequence. */
function commonLengths(
  a: readonly string[],
  b: readonly string[],
): (i: number, j: number) => number {
  const columns = b.length + 1;
  const lengths = new Int32Array((a.length + 1) * columns);
  const at = (i: number, j: number): number => lengths[i * columns + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lengths[i * columns + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  return at;
}

interface DiffLine {
  readonly mark: ' ' | '+' | '-';
  readonly text: string;
}

/** Every line of both texts, marked kept, taken out or put in; what goes said before what comes. */
function compared(a: readonly string[], b: readonly string[]): DiffLine[] {
  const length = commonLengths(a, b);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const left = a[i];
    const right = b[j];
    if (left !== undefined && left === right) {
      out.push({ mark: ' ', text: left });
      i += 1;
      j += 1;
    } else if (
      left !== undefined &&
      (right === undefined || length(i + 1, j) >= length(i, j + 1))
    ) {
      out.push({ mark: '-', text: left });
      i += 1;
    } else {
      out.push({ mark: '+', text: right ?? '' });
      j += 1;
    }
  }
  return out;
}

/**
 * The same, with only what is between the lines both begin and end with compared: that takes memory
 * by the lines of one times the lines of the other, and a file may be long and its change short.
 */
function marked(a: readonly string[], b: readonly string[]): DiffLine[] {
  const shorter = Math.min(a.length, b.length);
  let start = 0;
  while (start < shorter && a[start] === b[start]) {
    start += 1;
  }
  let end = 0;
  while (end < shorter - start && a.at(-1 - end) === b.at(-1 - end)) {
    end += 1;
  }
  const kept = (text: string): DiffLine => ({ mark: ' ', text });
  return [
    ...a.slice(0, start).map((text) => kept(text)),
    ...compared(a.slice(start, a.length - end), b.slice(start, b.length - end)),
    ...a.slice(a.length - end).map((text) => kept(text)),
  ];
}

/**
 * The lines that differ between two texts, with a line of context either side and `…` where lines
 * are left out: `-` taken out, `+` put in.
 */
export function lineDiff(before: string | undefined, after: string): string[] {
  const a = before === undefined ? [] : before.replace(/\n$/u, '').split('\n');
  const out = marked(a, after.replace(/\n$/u, '').split('\n'));
  const near = (index: number): boolean =>
    out.slice(Math.max(0, index - 1), index + 2).some((line) => line.mark !== ' ');
  const shown: string[] = [];
  let last = -1;
  for (const [index, line] of out.entries()) {
    if (!near(index)) {
      continue;
    }
    if (last !== -1 && index > last + 1) {
      shown.push('  …');
    }
    shown.push(`${line.mark} ${line.text}`);
    last = index;
  }
  return shown;
}
