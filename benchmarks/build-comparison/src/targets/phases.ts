/** The ways a build's wall time is divided into phases, shared by the targets that use them. */
import { readNextBuildTrace } from '../lib/next-trace.ts';
import type { CommandResult } from '../lib/process.ts';
import type { PhaseSplit } from './types.ts';

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * For a build whose first command runs `next build`, with any later command being adapter work:
 * the framework's build is Next.js's own `next-build` span less the adapter span inside it, the
 * adapter's work is that span plus every later command, and the rest of the wall time is what ran
 * outside Next.js's span — its own CLI starting, and whatever command wraps it.
 *
 * `adapter` says whether the build has one: a build that has, and a trace without its span, is a
 * trace that is read wrongly, and not a build with no adapter work.
 */
export async function splitByNextTrace(
  appDir: string,
  steps: readonly CommandResult[],
  { adapter, wrapper }: { readonly adapter: boolean; readonly wrapper: string },
): Promise<PhaseSplit> {
  const [first, ...later] = steps;
  if (first === undefined) {
    throw new Error('no build step ran');
  }
  const trace = await readNextBuildTrace(appDir, first);
  if (adapter !== (trace.adapterMs !== undefined)) {
    throw new Error(
      adapter
        ? 'the build has an adapter, and its trace has no span for it'
        : 'the build has no adapter, and its trace has a span for one',
    );
  }
  const laterMs = sum(later.map((step) => step.wallMs));
  const adapterMs = (trace.adapterMs ?? 0) + laterMs;
  const frameworkMs = trace.nextBuildMs - (trace.adapterMs ?? 0);
  return {
    frameworkMs,
    adapterMs: trace.adapterMs === undefined && later.length === 0 ? undefined : adapterMs,
    otherMs: first.wallMs - trace.nextBuildMs,
    method: `Framework build is the \`next-build\` span of Next.js's own \`.next/trace-build\`${
      trace.adapterMs === undefined ? '' : ', less its `adapter-handle-build-complete` span'
    }. ${wrapper}`,
  };
}

/** For a build that is one command with nothing to tell apart inside it. */
export function wholeBuild(steps: readonly CommandResult[], method: string): PhaseSplit {
  return {
    frameworkMs: sum(steps.map((step) => step.wallMs)),
    adapterMs: undefined,
    otherMs: undefined,
    method,
  };
}
