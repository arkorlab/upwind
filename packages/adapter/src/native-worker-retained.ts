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
import { renderedWorkerRequires } from './native-worker-requires.ts';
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
  return { code, modules: {}, parsed: () => parsedText(code) };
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
  const [first, ...others] = texts.filter(
    (text) => !textShowsNoNodeWorker(text.code) && mayUseNodeWorker(text.parsed().tree),
  );
  if (first === undefined) return;
  // Read as the one module they are written into: what one of them does to `worker_threads`, the
  // others find done. One that does not name the module takes no part in that.
  assertNoNodeWorker(
    others.length === 0 ? first : together([first, ...others], chunk.modules),
    options.nodeTarget,
  );
}

function together(texts: readonly RenderedText[], modules: OutputChunk['modules']): RenderedText {
  const code = texts.map((text) => `(()=>{${text.code}\n})();`).join('\n');
  return { code, modules, parsed: () => parsedText(code) };
}

function assertNoNodeWorker(text: RenderedText, nodeTarget: boolean): void {
  const { program, tree } = text.parsed();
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
}
