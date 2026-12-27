import { realpath } from 'node:fs/promises';

import type { Node } from '@oxc-project/types';
import type { OutputChunk } from 'rolldown';

import { parseChunk } from './chunk-ast.ts';
import { AuditError } from './dependencies.ts';
import { nativeOperationGuards } from './dynamic-loads.ts';
import type { NativeAddonEntryTrace } from './native-addons.ts';
import { nativeBindings, walk } from './native-ast.ts';
import { ownedNativeFiles } from './native-ownership.ts';
import { textShowsNoNodeWorker } from './native-worker-inert.ts';
import { mayWriteToWorkerModule, renderedWorkerRequires } from './native-worker-requires.ts';
import { mayUseNodeWorker, retainedWorkerCapabilityNodes } from './native-worker.ts';

function nativeTraceFiles(trace: NativeAddonEntryTrace): ReadonlySet<string> {
  const files = new Set(trace.importers);
  for (const file of Object.values(trace.assets)) files.add(file);
  return files;
}

async function retainedNativeSource(
  chunk: OutputChunk,
  traces: readonly NativeAddonEntryTrace[],
): Promise<boolean> {
  for (const trace of traces) {
    if (Object.values(trace.assets).every((file) => !file.endsWith('.node'))) continue;
    const files = nativeTraceFiles(trace);
    for (const file of files) {
      if (file.endsWith('.node')) continue;
      const canonical = await realpath(file);
      const retained = chunk.modules[canonical] ?? chunk.modules[file];
      if (retained === undefined || retained.code === null) continue;
      if ((await ownedNativeFiles(canonical, [trace])).length > 0) return true;
    }
  }
  return false;
}

/** Code as the analysis reads it; made only where its text does not answer the question. */
interface ParsedText {
  readonly program: Node;
  readonly tree: readonly Node[];
}

/** One text of a Function's code: its bundle, or a file compiled apart from it (`compiled-files.ts`). */
export interface RenderedText extends Pick<OutputChunk, 'code' | 'modules'> {
  readonly parsed: () => ParsedText;
}

/** The Function's bundle, parsed once for however many questions its letters do not answer. */
export function renderedBundle({ code, modules }: OutputChunk): RenderedText {
  let parsed: ParsedText | undefined;
  return {
    code,
    modules,
    parsed() {
      parsed ??= parsedText(code);
      return parsed;
    },
  };
}

/** A file compiled apart, of which there may be thousands: its tree is let go once it is asked. */
export function renderedFile(code: string): RenderedText {
  return { code, modules: {}, parsed: () => parsedText(asProgram(code)) };
}

/** A text as the module has it, which is as a function's body: it may return, and no program may. */
function asProgram(code: string): string {
  return `(function(exports,module){${code}\n})();`;
}

function parsedText(code: string): ParsedText {
  const program = parseChunk(code);
  return { program, tree: walk(program) };
}

/**
 * A native asset alone is insufficient: an owning physical source must still be retained. It is,
 * wherever its code went: the bundle lists a file compiled apart as it lists its own.
 */
export async function assertRetainedNativeWorkerCapability(
  chunk: OutputChunk,
  texts: readonly RenderedText[],
  options: { readonly traces: readonly NativeAddonEntryTrace[]; readonly nodeTarget: boolean },
): Promise<void> {
  if (!(await retainedNativeSource(chunk, options.traces))) return;
  // A route's own entry owns every binary its trace lists, and Next.js lists `sharp`'s beside any
  // route that draws an image with `next/og`, which loads none of it. Such a chunk gets here with
  // nothing native in it and, usually, no Worker started in it either: its text says so, and where
  // the text does not, the tree may (`mayUseNodeWorker`).
  // They are asked one at a time: webpack writes a package that names the module into every page that
  // uses it, and the trees of all of a large application's pages are more than Node.js's heap holds.
  const naming: RenderedText[] = [];
  let writes = false;
  for (const text of texts) {
    if (textShowsNoNodeWorker(text.code)) continue;
    const parsed = text.parsed();
    if (!mayUseNodeWorker(parsed.tree)) continue;
    naming.push(text);
    writes = assertNoNodeWorker(text, parsed, options.nodeTarget) || writes;
  }
  // What one of them writes to the module, the others find there. Only then does the answer for one
  // depend on another, and they are read as the one module they are written into.
  if (writes && naming.length > 1) {
    const all = together(naming, chunk.modules);
    assertNoNodeWorker(all, all.parsed(), options.nodeTarget);
  }
}

function together(texts: readonly RenderedText[], modules: OutputChunk['modules']): RenderedText {
  const code = texts.map((text) => asProgram(text.code)).join('\n');
  return { code, modules, parsed: () => parsedText(code) };
}

/** Refuses code that may start a Worker, and says of other code whether it may write to the module. */
function assertNoNodeWorker(
  text: RenderedText,
  { program, tree }: ParsedText,
  nodeTarget: boolean,
): boolean {
  if (program.type !== 'Program') throw new AuditError('Invalid retained native Worker program');
  const bindings = nativeBindings(program);
  const guards = nodeTarget ? undefined : nativeOperationGuards(program);
  if (
    retainedWorkerCapabilityNodes(tree, bindings, renderedWorkerRequires(text, tree, bindings), {
      guards,
      nodeTarget,
    }).length > 0
  )
    throw new AuditError('A retained Node Worker has unclassified owned native child dependencies');
  return mayWriteToWorkerModule(text, tree, bindings);
}
