import type { Environment } from './environment.ts';
import { run } from './programs.ts';

/**
 * The pages a run asks of the copy's build, each through `upwind inspect`: what `preview --check`
 * leaves unjudged, a dynamic route above all, is only known by asking a page of it.
 */

export interface AskedPage {
  readonly path: string;
  readonly status: number | undefined;
  /** What `upwind inspect` calls the answer, the worse of its two requests' (`Outcome`). */
  readonly outcome: string;
  readonly why: string | undefined;
  readonly location: string | undefined;
  /** `worked`, `failed`, or `unseen`: an answer that says nothing of whether the page works. */
  readonly verdict: 'failed' | 'unseen' | 'worked';
}

interface Answer {
  readonly status?: number;
  readonly outcome?: string;
  readonly why?: string;
  readonly location?: string;
  readonly error?: string;
}

/** From the worst an answer can be to the best. */
const ORDER = [
  'unanswered',
  'server-error',
  'incomplete',
  'client-error',
  'not-found',
  'refused',
  'redirect',
  'answered',
];
const PAGE_MS = 180_000;

function verdictOf(outcome: string, asked: boolean): AskedPage['verdict'] {
  if (outcome === 'answered') {
    return 'worked';
  }
  // What is behind a redirect or a sign-in was not seen.
  if (outcome === 'redirect' || outcome === 'refused') {
    return 'unseen';
  }
  // An app may have no home page; a page the person named is one that should be there.
  const absent = outcome === 'not-found' || outcome === 'client-error';
  return absent && !asked ? 'unseen' : 'failed';
}

/** The JSON object a command of this CLI printed; nothing where it printed none. */
export function resultIn(stdout: string): Readonly<Record<string, unknown>> | undefined {
  try {
    return JSON.parse(stdout) as Readonly<Record<string, unknown>>;
  } catch {
    return undefined;
  }
}

/** What a result says went wrong, where it says. */
export function errorIn(result: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const error = result?.['error'] as { readonly message?: unknown } | undefined;
  return typeof error?.message === 'string' ? error.message : undefined;
}

/** Ask one page of the build in `app`; `asked` where the person named it. */
export async function askPage(input: {
  readonly path: string;
  readonly asked: boolean;
  /** `upwind`, as a program and what comes before its own arguments. */
  readonly cli: readonly [string, ...string[]];
  readonly app: string;
  readonly envFiles: readonly string[];
  readonly env: Environment;
  readonly signal: AbortSignal;
}): Promise<AskedPage> {
  const [command, ...before] = input.cli;
  const ended = await run({
    command,
    args: [...before, 'inspect', input.path, input.app, '--json', ...input.envFiles],
    cwd: input.app,
    env: input.env,
    timeoutMs: PAGE_MS,
    signal: input.signal,
  });
  const result = resultIn(ended.stdout);
  const answers = (result?.['answers'] ?? []) as readonly Answer[];
  const ranked = answers
    .map((answer) => ({ ...answer, outcome: answer.outcome ?? 'unanswered' }))
    .toSorted((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome));
  const [worst] = ranked;
  const outcome = worst?.outcome ?? 'unanswered';
  return {
    path: input.path,
    status: worst?.status,
    outcome,
    why: worst?.why ?? worst?.error ?? errorIn(result),
    location: worst?.location,
    verdict: verdictOf(outcome, input.asked),
  };
}
