import { readFile } from 'node:fs/promises';

import type { ArrowFunctionExpression, Function as FunctionNode, Node } from '@oxc-project/types';
import { Visitor } from 'rolldown/utils';

import { parseChunk } from './chunk-ast.ts';

/**
 * Whether what the build compiled for a Function requires `node:vm` for the Workflow SDK alone.
 *
 * The SDK has two engines, and its runtime imports both: the one a workflow runs on here, and one that
 * replays it in a context of `node:vm` (`NODE_VM_SOURCE` in `loader-hooks.ts`). The import comes with
 * whatever has the runtime. The flow route does, in a Function of its own, and so does an application
 * that imports `workflow/runtime`, which is where `getWorld()` is: a page that lists the runs asks for
 * it, and so does the `instrumentation.ts` the SDK has a project write to start a World of its own. No
 * workflow runs in the application's Function, so nothing there calls what was imported, and a build
 * that told of it would send whoever reads that looking for a route that fails, where none does.
 *
 * What another package has `node:vm` for is what the audit is there to tell of, so who asks for it is
 * looked up. Turbopack and webpack both write a chunk as a table of modules, each a function under an
 * id. A module Node.js has is one of them, which the others ask for by its id, or a `require` in the
 * one module that wants it. Neither bundler says which package a module came from, and the SDK's are
 * told by what is in them. Where a chunk reads otherwise than this, nobody in it is known to be the
 * SDK, and the audit tells of its `node:vm` as of any other.
 */

/**
 * What each module of the SDK that imports `node:vm` has in its code, in every release from 5.0.0 on:
 * strings, which stay as they are when a bundler shortens names and makes one module of several. They
 * are the registry a workflow is looked up in (`workflow.js`), the key its compiled script is kept
 * under (`vm/script-cache.js`), and what a digest refuses in its context (`vm/index.js`).
 */
const SDK_SAYS = [
  '__private_workflows',
  '@workflow/core//vmScriptCache',
  'crypto.subtle.digest does not accept SharedArrayBuffer-backed views',
];

type ModuleId = number | string;
type Factory = ArrowFunctionExpression | FunctionNode;

const VM: ReadonlySet<ModuleId> = new Set(['node:vm', 'vm']);

/** A module of a chunk's table, and what it calls with one of the ids that were looked for. */
interface ChunkModule {
  /** What the others ask for it by: more than one, where the bundler made one module of several. */
  readonly ids: readonly ModuleId[];
  readonly code: string;
  /** The names of what it is handed as it is made, which it asks for the others with. */
  readonly handed: readonly string[];
  /** The names it calls, or calls a member of, with one of those ids. */
  readonly calls: ReadonlySet<string>;
}

function isFactory(node: Node | null | undefined): node is Factory {
  return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
}

function idOf(node: Node | null | undefined): ModuleId | undefined {
  return node?.type === 'Literal' &&
    (typeof node.value === 'number' || typeof node.value === 'string')
    ? node.value
    : undefined;
}

/** What a chunk's table is written as: ids, and the function that makes the module they name. */
interface TableEntry {
  readonly ids: readonly ModuleId[];
  readonly factory: Factory;
}

/** Turbopack's table: a list, in which each function has its ids right before it. */
function entriesOf(elements: readonly (Node | null)[]): TableEntry[] {
  const entries: TableEntry[] = [];
  let ids: ModuleId[] = [];
  for (const element of elements) {
    const id = idOf(element);
    if (id !== undefined) {
      ids.push(id);
      continue;
    }
    if (isFactory(element) && ids.length > 0) entries.push({ ids, factory: element });
    ids = [];
  }
  return entries;
}

/** The entries that are in no other: a function inside a module is the module's own business. */
function outermost(entries: readonly TableEntry[]): TableEntry[] {
  const found: TableEntry[] = [];
  const ordered = entries.toSorted((a, b) => a.factory.start - b.factory.start);
  for (const entry of ordered) {
    if (entry.factory.start >= (found.at(-1)?.factory.end ?? 0)) found.push(entry);
  }
  return found;
}

/**
 * The modules of a chunk that call something with one of `wanted`: `require("node:vm")`, or the
 * `a.i(81543)` and `c(81543)` that Turbopack and webpack ask for a module with. Where such a call is
 * in no module of the table, one stands for it that has no id and says nothing.
 */
function modulesCalling(code: string, wanted: ReadonlySet<ModuleId>): ChunkModule[] {
  const entries: TableEntry[] = [];
  const calls: { readonly at: number; readonly on: string }[] = [];
  // The parser's own names for its nodes.
  /* eslint-disable @typescript-eslint/naming-convention */
  new Visitor({
    ArrayExpression({ elements }) {
      entries.push(...entriesOf(elements));
    },
    // Webpack's table: an object, whose keys are the ids.
    Property({ key, value }) {
      const id = idOf(key);
      if (id !== undefined && isFactory(value)) entries.push({ ids: [id], factory: value });
    },
    CallExpression({ start, callee, arguments: given }) {
      const on = callee.type === 'MemberExpression' ? callee.object : callee;
      const ids = given.map((argument) => idOf(argument));
      if (on.type === 'Identifier' && ids.some((id) => id !== undefined && wanted.has(id))) {
        calls.push({ at: start, on: on.name });
      }
    },
  }).visit(parseChunk(code));
  /* eslint-enable @typescript-eslint/naming-convention */

  const modules: ChunkModule[] = [];
  let placed = 0;
  for (const { ids, factory } of outermost(entries)) {
    const own = calls.filter(({ at }) => at >= factory.start && at < factory.end);
    placed += own.length;
    modules.push({
      ids,
      code: code.slice(factory.start, factory.end),
      handed: factory.params.flatMap((param) => (param.type === 'Identifier' ? [param.name] : [])),
      calls: new Set(own.map(({ on }) => on)),
    });
  }
  if (placed < calls.length) {
    modules.push({ ids: [], code: '', handed: [], calls: new Set(calls.map(({ on }) => on)) });
  }
  return modules.filter(({ calls: made }) => made.size > 0);
}

/** Whether it is the SDK's, or was made of a module of the SDK's and others by the bundler. */
function isTheSdks({ code }: ChunkModule): boolean {
  return SDK_SAYS.some((said) => code.includes(said));
}

/** Whether `code` may name the module: a number as it is, and a string up to the quote that ends it. */
function names(code: string, id: ModuleId): boolean {
  return typeof id === 'number'
    ? code.includes(String(id))
    : code.includes(`${id}"`) || code.includes(`${id}'`);
}

/**
 * The same modules, of every one of `files` that has one of `wanted` in it. Read one after another:
 * together the files of a large application are hundreds of megabytes.
 */
async function modulesCallingIn(
  files: readonly string[],
  wanted: ReadonlySet<ModuleId>,
): Promise<ChunkModule[]> {
  const found: ChunkModule[] = [];
  for (const file of files) {
    const code = await readFile(file, 'utf8');
    if ([...wanted].some((id) => names(code, id))) found.push(...modulesCalling(code, wanted));
  }
  return found;
}

/** The modules that ask for the one of these ids, with what they were handed to ask with. */
async function modulesAskingFor(
  ids: ReadonlySet<ModuleId>,
  files: readonly string[],
): Promise<ChunkModule[]> {
  const calling = await modulesCallingIn(files, ids);
  return calling.filter(({ calls, handed }) => handed.some((name) => calls.has(name)));
}

/**
 * Whether the modules in `files` require `node:vm` for the Workflow SDK alone. `files` are all that
 * hold the code of one Function, any of which may ask for a module that another one has.
 */
export async function isVmTheSdks(files: readonly string[]): Promise<boolean> {
  const calling = await modulesCallingIn(files, VM);
  const requiring = calling.filter(({ calls }) => calls.has('require'));
  // What requires it and is not the SDK's is a module that hands it on to whoever asks for that one.
  const handing = requiring.filter((module) => !isTheSdks(module)).map(({ ids }) => ids);
  const distinct = new Map(handing.map((ids) => [ids.join(','), new Set(ids)]));
  for (const ids of distinct.values()) {
    const asking = await modulesAskingFor(ids, files);
    if (asking.length === 0 || asking.some((module) => !isTheSdks(module))) return false;
  }
  return requiring.length > 0;
}

/** The same, read out of `files` once whoever asks it: each bundle of the Function's code may. */
export function vmIsTheSdksOnce(files: readonly string[]): () => Promise<boolean> {
  let answer: Promise<boolean> | undefined;
  return () => {
    answer ??= isVmTheSdks(files);
    return answer;
  };
}
