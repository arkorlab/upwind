import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

import type { Node, Program } from '@oxc-project/types';
import type { OutputChunk, Plugin } from 'rolldown';

import { parseChunk } from './chunk-ast.ts';
import { jsLiteral } from './codegen.ts';
import { isStandIn } from './compiled-files.ts';
import { AuditError } from './dependencies.ts';
import { addonsIn, type NativeAddonEntryTrace } from './native-addons.ts';
import { identifier, nativeBindings, stringOf, walk } from './native-ast.ts';
import { nativeOperationGuards } from './native-guards.ts';
import type { NativeLoaderSource } from './native-loaders.ts';
import {
  isNativeOperation,
  mayUseNativeOperation,
  nativeOperationEdit,
  type NativeEdit,
  type NativeOperationContext,
} from './native-operations.ts';
import { isLoweredBeforeAnalysis, nativeSourceAnalysis } from './native-source-parser.ts';
import { mayHoldNativeOperation } from './native-source-scan.ts';
import {
  assertRetainedNativeWorkerCapability,
  type ParsedChunk,
} from './native-worker-retained.ts';
import { mayUseNodeWorker, nativeWorkerEdit, type NativeWorkerSite } from './native-worker.ts';

const MARKER = '__UPWIND_NATIVE_CAPABILITY__';
const CHILD_MARKER = '__UPWIND_NATIVE_WORKER_CHILD__';
const KIB = 1024;
const MIB = KIB * KIB;
const MAX_SOURCE_MIB = 32;
const MAX_SOURCE_BYTES = MAX_SOURCE_MIB * MIB;
const RESERVED_MARKER = 'reserved native analysis marker appears in application source';

export interface NativeLoad {
  readonly kind: 'direct' | 'dlopen' | 'bindings' | 'node-gyp-build';
  readonly importer: string;
  readonly binary: string;
  /** Original proved dlopen filename, when its regular binary resolves through a symlink. */
  readonly binaryAlias?: string | undefined;
  readonly owners: readonly string[];
  readonly esm?: true;
  readonly loaderSources?: readonly NativeLoaderSource[] | undefined;
}

/** A load of an addon that is still in a chunk. */
export interface NativeSite {
  /** What the marker that stands in its place names it by. */
  readonly id: string;
  /** The module that makes it. */
  readonly importer: string;
  /** What it loads, or why that cannot be told. */
  readonly load: NativeLoad | AuditError;
}

interface NativeLoadsOptions {
  readonly nodeTarget?: boolean;
  /** What a marker and a refusal name a module from, so as not to say where the project is. */
  readonly projectDir?: string;
}

interface WorkerSourceIdentity {
  readonly analysisSha256: string;
  /** Input to this transform, before native markers; earlier analysis plugins may have run. */
  readonly sourceSha256: string;
}
interface WorkerSiteDiagnostic extends NativeWorkerSite, WorkerSourceIdentity {}
interface NativeChild {
  readonly binaries: readonly string[];
  readonly site: WorkerSiteDiagnostic;
}

function workerSourceIdentity(source: string, analysis: string): WorkerSourceIdentity {
  const sourceSha256 = createHash('sha256').update(source).digest('hex');
  return {
    analysisSha256:
      source === analysis ? sourceSha256 : createHash('sha256').update(analysis).digest('hex'),
    sourceSha256,
  };
}

function childSiteMarker(
  source: string,
  analysis: string,
  mark: (binaries: readonly string[], site: WorkerSiteDiagnostic) => string,
): (binaries: readonly string[], site: NativeWorkerSite) => string {
  let identity: WorkerSourceIdentity | undefined;
  return (binaries, site) => {
    identity ??= workerSourceIdentity(source, analysis);
    return mark(binaries, {
      analysisSha256: identity.analysisSha256,
      end: site.end,
      kind: site.kind,
      sourceSha256: identity.sourceSha256,
      start: site.start,
    });
  };
}

export class NativeFunctionRequiredError extends Error {
  readonly loads: readonly NativeLoad[];

  constructor(loads: readonly NativeLoad[], options: ErrorOptions = {}) {
    super('This Function requires a native Node.js runtime', options);
    this.name = 'NativeFunctionRequiredError';
    this.loads = loads;
  }
}

/** Whether `code` has what stands in a bundle for the load of an addon, or a module that spells it. */
export function holdsMarker(code: string): boolean {
  return code.includes(MARKER) || code.includes(CHILD_MARKER);
}

function markerId(node: Extract<Node, { type: 'CallExpression' }>): string {
  const id = node.arguments.length === 1 ? stringOf(node.arguments[0]) : undefined;
  if (id === undefined) throw new AuditError('Malformed native capability marker');
  return id;
}

function applyEdits(source: string, edits: readonly NativeEdit[]): string {
  let code = source;
  const ordered = edits.toSorted((a, b) => b.start - a.start);
  for (const edit of ordered) code = code.slice(0, edit.start) + edit.text + code.slice(edit.end);
  return code;
}

function assertMarkerIdentifiers(tree: readonly Node[]): void {
  if (
    tree.some((node) => {
      return (
        node.type === 'Identifier' &&
        (node.name.includes(MARKER) || node.name.includes(CHILD_MARKER))
      );
    })
  )
    throw new AuditError(RESERVED_MARKER);
}

async function collectEdits(
  tree: readonly Node[],
  context: NativeOperationContext,
  worker: Parameters<typeof nativeWorkerEdit>[1] | undefined,
  local: () => string,
): Promise<NativeEdit[]> {
  const edits: NativeEdit[] = [];
  for (const node of tree) {
    if (
      worker !== undefined &&
      (node.type === 'CallExpression' ||
        node.type === 'NewExpression' ||
        node.type === 'ReturnStatement' ||
        node.type === 'ArrowFunctionExpression')
    ) {
      const child = await nativeWorkerEdit(node, worker);
      if (child !== undefined) {
        edits.push(child);
        continue;
      }
    }
    if (!isNativeOperation(node, context.bindings)) continue;
    const edit = await nativeOperationEdit(node, context, local);
    if (edit !== undefined) edits.push(edit);
  }
  return edits;
}

/**
 * What the markers left in a Worker's code are: calls of a function that throws, as each load would,
 * what `messageOf` says of it. Declared after the code, which a declaration may be, so that the lines
 * of its source map stay where they are.
 */
export function nativeMarkersSource(
  sites: readonly NativeSite[],
  messageOf: (site: NativeSite) => string,
): string {
  if (sites.length === 0) return '';
  const messages = Object.fromEntries(sites.map((site) => [site.id, messageOf(site)]));
  return `\nfunction ${MARKER}(id){throw Object.assign(new Error(${jsLiteral(messages)}[id]),{code:"ERR_DLOPEN_FAILED"})}\n`;
}

/**
 * Finds the loads of addons, and leaves a marker for each in the bundle. Of a Node.js bundle only the
 * analysis has them, and never the artifact.
 */
export function nativeLoadsPlugin(
  traces: readonly NativeAddonEntryTrace[],
  options: NativeLoadsOptions = {},
): {
  readonly plugin: Plugin;
  /**
   * The files with something in them to follow. What each became is a matter of the traces and of what
   * is on disk beside it, and not of its text alone.
   */
  readonly analysed: ReadonlySet<string>;
  /** The loads that `code` kept: a chunk's, or a file's compiled apart from one, by its own syntax. */
  sites(code: string, syntax?: () => Program): Promise<readonly NativeSite[]>;
  /** The same for a Node.js target, which is refused where one of them cannot be told. */
  retained(chunk: OutputChunk): Promise<readonly NativeLoad[]>;
} {
  const candidates = addonsIn(traces).length > 0;
  const loads = new Map<string, Pick<NativeSite, 'importer' | 'load'>>();
  const children = new Map<string, NativeChild>();
  const analysed = new Set<string>();
  /**
   * Marks the loads of a module, each by the module and its place among the module's own. Numbered
   * together, they would go by which module was read first, which is another one each time, and a
   * build of the same application would come out another.
   */
  function markIn(importer: string): {
    readonly mark: NativeOperationContext['mark'];
    /** A name for what an import of an addon declares, which no other in the module has. */
    readonly local: () => string;
  } {
    const { projectDir } = options;
    const file = projectDir === undefined ? importer : path.relative(projectDir, importer);
    let count = 0;
    return {
      mark(load) {
        count += 1;
        const id = `${file.split(path.sep).join('/')}#${String(count)}`;
        loads.set(id, {
          importer,
          load:
            load instanceof Error && !(load instanceof AuditError)
              ? new AuditError(load.message, { cause: load })
              : load,
        });
        return `${MARKER}(${JSON.stringify(id)})`;
      },
      local: () => `__upwindNativeImport${String(count)}`,
    };
  }
  function markChild(binaries: readonly string[], site: WorkerSiteDiagnostic): string {
    const id = String(children.size);
    children.set(id, { binaries, site });
    return `${CHILD_MARKER}(${JSON.stringify(id)})`;
  }

  /** The loads the chunk kept, by the markers left standing in it; a child's marker is refused. */
  async function sitesIn(tree: readonly Node[]): Promise<NativeSite[]> {
    const ids = new Set(
      tree.flatMap((node) => {
        if (node.type !== 'CallExpression' || !identifier(node.callee, MARKER)) return [];
        return [markerId(node)];
      }),
    );
    for (const node of tree) {
      if (node.type !== 'CallExpression' || !identifier(node.callee, CHILD_MARKER)) continue;
      const child = children.get(markerId(node));
      if (child === undefined) throw new AuditError('Unrecognized native child marker');
      throw new AuditError(
        `A retained Node Worker has unclassified owned native child dependencies; analysis site ${JSON.stringify(child.site)}`,
      );
    }
    return Promise.all(
      [...ids].map(async (id) => {
        const site = loads.get(id);
        if (site === undefined) throw new AuditError('unrecognized native capability marker');
        const { importer, load } = site;
        if (load instanceof Error) return { id, importer, load };
        const binary = await realpath(load.binary);
        const aliased = load.kind === 'dlopen' && load.binary !== binary;
        return {
          id,
          importer,
          load: { ...load, binary, ...(aliased && { binaryAlias: load.binary }) },
        };
      }),
    );
  }
  return {
    plugin: {
      name: 'upwind-native-capabilities',
      async transform(source, importer) {
        if (!candidates || !/\.[cm]?[jt]sx?$/u.test(importer)) return null;
        // What a file compiled apart still asks the bundle for was judged where the file asks for it.
        if (isStandIn(source)) return null;
        // Asked of every module, one that is not analysed included: a marker it spelled itself
        // would stand in the chunk for a load of another's.
        if (holdsMarker(source)) throw new AuditError(RESERVED_MARKER);
        // What the analysis acts on is rare, and shows in the text (`native-source-scan.ts`): a
        // module without it is not parsed. What the analysis reads of TypeScript and JSX is not
        // their text, so they always are.
        if (!isLoweredBeforeAnalysis(importer) && !mayHoldNativeOperation(source)) return null;
        if (Buffer.byteLength(source) > MAX_SOURCE_BYTES)
          throw new AuditError('native analysis source exceeds its limit');
        const target = options.nodeTarget === true ? 'node' : 'worker';
        const analysis = nativeSourceAnalysis(source, importer, { target });
        const program = analysis.program;
        const tree = walk(program);
        assertMarkerIdentifiers(tree);
        // A single traced binary puts even Next.js's own runtime through this plugin. Check
        // decoded syntax before building scopes and guard information for every statement in it.
        const checkWorker = mayUseNodeWorker(tree);
        if (!checkWorker && tree.every((node) => !mayUseNativeOperation(node))) return null;
        const bindings = nativeBindings(program);
        const watchesWorkers = checkWorker && options.nodeTarget === true;
        // Up to here a module is what its text says, whatever is on disk.
        if (!watchesWorkers && tree.every((node) => !isNativeOperation(node, bindings)))
          return null;
        analysed.add(importer);
        const { mark, local } = markIn(importer);
        const context: NativeOperationContext = {
          projectDir: options.projectDir ?? path.dirname(importer),
          importer,
          code: analysis.code,
          traces,
          bindings,
          guards: nativeOperationGuards(program, target),
          nodeTarget: options.nodeTarget === true,
          mark,
        };
        const worker = {
          source: analysis.code,
          importer,
          traces,
          tree,
          bindings,
          markChild: childSiteMarker(source, analysis.code, markChild),
        };
        const edits = await collectEdits(tree, context, watchesWorkers ? worker : undefined, local);
        if (edits.length === 0) return null;
        return { code: applyEdits(analysis.code, edits), moduleType: 'js' };
      },
    },
    analysed,
    // Markers are written by the transform above, which runs only when some trace offers a
    // binary. Where none does, a marker in the code is one the application spelled itself, and
    // the code says so in as many letters: Rolldown writes an identifier out decoded, however
    // its source escaped it. Code without those letters has no marker to find, and is not
    // parsed to learn it.
    sites: async (code, syntax = () => parseChunk(code)) =>
      holdsMarker(code) ? sitesIn(walk(syntax())) : [],
    async retained(chunk) {
      const marked = holdsMarker(chunk.code);
      if (!candidates && !marked) return [];
      // What is left to ask of a chunk without a marker is asked of its text first.
      let parsed: ParsedChunk | undefined;
      const parse = (): ParsedChunk => {
        if (parsed === undefined) {
          const program = parseChunk(chunk.code);
          parsed = { program, tree: walk(program) };
        }
        return parsed;
      };
      const sites = marked ? await sitesIn(parse().tree) : [];
      const retained = sites.map(({ load }) => {
        if (load instanceof Error) throw load;
        return load;
      });
      if (candidates) await assertRetainedNativeWorkerCapability(chunk, parse, traces);
      return retained;
    },
  };
}
