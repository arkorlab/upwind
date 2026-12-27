import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';

import type { Node } from '@oxc-project/types';
import type { OutputChunk, Plugin } from 'rolldown';

import { AuditError } from './dependencies.ts';
import { nativeOperationGuards } from './dynamic-loads.ts';
import type { NativeAddonEntryTrace } from './native-addons.ts';
import { identifier, nativeBindings, stringOf, walk } from './native-ast.ts';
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
  renderedBundle,
  renderedFile,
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

interface NativeLoadsOptions {
  readonly nodeTarget?: boolean;
  /** A genuine native load becomes a placement error before any Worker artifact can be returned. */
  readonly placementProbe?: boolean;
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

function isPlacementSignal(options: NativeLoadsOptions, retained: readonly NativeLoad[]): boolean {
  return options.placementProbe === true && options.nodeTarget !== true && retained.length > 0;
}

export class NativeFunctionRequiredError extends Error {
  readonly loads: readonly NativeLoad[];

  constructor(loads: readonly NativeLoad[], options: ErrorOptions = {}) {
    super('This Function requires a native Node.js runtime', options);
    this.name = 'NativeFunctionRequiredError';
    this.loads = loads;
  }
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

/** Analysis-only markers never enter a published Worker or the physical Node artifact. */
export function nativeLoadsPlugin(
  traces: readonly NativeAddonEntryTrace[],
  options: NativeLoadsOptions = {},
): {
  readonly plugin: Plugin;
  /** Whether there is a binary to look for the loads of: without one, no file is analysed. */
  readonly analyses: boolean;
  /**
   * The files that were. What each became is a matter of the traces and of what is on disk beside it,
   * and not of its text alone.
   */
  readonly analysed: ReadonlySet<string>;
  /** Those the Function's code keeps: in `chunk`, and in the files compiled apart from it. */
  retained(chunk: OutputChunk, apart?: readonly string[]): Promise<readonly NativeLoad[]>;
} {
  const candidates = traces.some((trace) =>
    Object.values(trace.assets).some((file) => file.endsWith('.node')),
  );
  const loads = new Map<string, NativeLoad | Error>();
  const children = new Map<string, NativeChild>();
  const analysed = new Set<string>();
  let ordinal = 0;
  function nextId(): string {
    const id = String(ordinal);
    ordinal += 1;
    return id;
  }
  function mark(load: NativeLoad | Error): string {
    const id = nextId();
    loads.set(id, load);
    return `${MARKER}(${JSON.stringify(id)})`;
  }
  function markChild(binaries: readonly string[], site: WorkerSiteDiagnostic): string {
    const id = nextId();
    children.set(id, { binaries, site });
    return `${CHILD_MARKER}(${JSON.stringify(id)})`;
  }

  /** The loads the chunk kept, by the markers left standing in it; a child's marker is refused. */
  async function retainedLoads(tree: readonly Node[]): Promise<NativeLoad[]> {
    const ids = new Set(
      tree.flatMap((node) => {
        if (node.type !== 'CallExpression' || !identifier(node.callee, MARKER)) return [];
        return [markerId(node)];
      }),
    );
    const retained = await Promise.all(
      [...ids].map(async (id) => {
        const load = loads.get(id);
        if (load === undefined) throw new AuditError('unrecognized native capability marker');
        if (load instanceof Error) throw load;
        const binary = await realpath(load.binary);
        return {
          ...load,
          binary,
          ...(load.kind === 'dlopen' && load.binary !== binary && { binaryAlias: load.binary }),
        };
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
    return retained;
  }
  return {
    plugin: {
      name: 'upwind-native-capabilities',
      async transform(source, importer) {
        if (!candidates || !/\.[cm]?[jt]sx?$/u.test(importer)) return null;
        // Asked of every module, one that is not analysed included: a marker it spelled itself
        // would stand in the chunk for a load of another's.
        if (source.includes(MARKER) || source.includes(CHILD_MARKER))
          throw new AuditError(RESERVED_MARKER);
        // What the analysis acts on is rare, and shows in the text (`native-source-scan.ts`): a
        // module without it is not parsed. What the analysis reads of TypeScript and JSX is not
        // their text, so they always are.
        if (!isLoweredBeforeAnalysis(importer) && !mayHoldNativeOperation(source)) return null;
        analysed.add(importer);
        if (Buffer.byteLength(source) > MAX_SOURCE_BYTES)
          throw new AuditError('native analysis source exceeds its limit');
        const analysis = nativeSourceAnalysis(source, importer, {
          target: options.nodeTarget === true ? 'node' : 'worker',
        });
        const program = analysis.program;
        const tree = walk(program);
        assertMarkerIdentifiers(tree);
        // A single traced binary puts even Next.js's own runtime through this plugin. Check
        // decoded syntax before building scopes and guard information for every statement in it.
        const checkWorker = mayUseNodeWorker(tree);
        if (!checkWorker && tree.every((node) => !mayUseNativeOperation(node))) return null;
        const bindings = nativeBindings(program);
        const context: NativeOperationContext = {
          importer,
          traces,
          bindings,
          guards: nativeOperationGuards(program),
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
          nodeTarget: options.nodeTarget === true,
          guards: context.guards,
        };
        const edits = await collectEdits(
          tree,
          context,
          checkWorker ? worker : undefined,
          () => `__upwindNativeImport${ordinal}`,
        );
        if (edits.length === 0) return null;
        return { code: applyEdits(analysis.code, edits), moduleType: 'js' };
      },
    },
    analyses: candidates,
    analysed,
    async retained(chunk, apart = []) {
      const retained: NativeLoad[] = [];
      const texts = [renderedBundle(chunk), ...apart.map((code) => renderedFile(code))];
      for (const { code, parsed } of texts) {
        // Markers are written by the transform above, which runs only when some trace offers a
        // binary. Where none does, a marker in the code is one the application spelled itself, and
        // the code says so in as many letters: Rolldown writes an identifier out decoded, however
        // its source escaped it. Code without those letters has no marker to find, and is not
        // parsed to learn it; what is left to ask of it then is asked of its text first.
        if (code.includes(MARKER) || code.includes(CHILD_MARKER))
          retained.push(...(await retainedLoads(parsed().tree)));
      }
      if (candidates && !isPlacementSignal(options, retained))
        await assertRetainedNativeWorkerCapability(chunk, texts, {
          traces,
          nodeTarget: options.nodeTarget === true,
        });
      return retained;
    },
  };
}
