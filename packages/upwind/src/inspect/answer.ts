import type { Properties } from '@stayingupwind/telemetry';

import type { DocumentReading } from './document.ts';

/**
 * How one answer of `upwind inspect` was served, read from what the answer says of itself and of
 * nothing else: its status; Next.js's account of its own cache (`x-nextjs-cache`); the edge's
 * account of what it did (`x-arkor-edge`), its decision, its reason and the cache it read from; the
 * caching it asks of whatever is in front of it; and how long it took to start and to end.
 *
 * Next.js's cache and the edge are said apart, and neither is read as the other: `x-nextjs-cache:
 * HIT` is Next.js answering from a cache of its own, behind the edge — it says nothing of whether
 * the edge served the answer from its storage, which only the edge's own header says. What an
 * answer does not say is `unknown`, never a guess: whether a page has a static shell, which parts of
 * it are dynamic, what Cache Components did with it — none of that is in a header, so none of it
 * is said.
 */

/** The edge's own header: `kind;key=value;…`. */
export const EDGE_HEADER = 'x-arkor-edge';
const NEXT_CACHE_HEADER = 'x-nextjs-cache';

export interface EdgeAccount {
  /** The first part of the edge's header, as the edge names what it did; `unknown` where none. */
  readonly decision: string;
  /** What that is, in words; `unknown` where the edge did not say. */
  readonly meaning: string;
  /** Why, where the edge said (`reason=`). */
  readonly reason: string | undefined;
  /** Where the edge read what it served from, where it said (`src=`). */
  readonly source: string | undefined;
  /** The header as it came. */
  readonly raw: string | undefined;
}

/** What an answer comes to for whoever asked: read from its status and its document, and no more. */
export type Outcome =
  /** Answered, and its document whole. */
  | 'answered'
  | 'redirect'
  /** 401 or 403: what is behind the sign-in was not seen. */
  | 'refused'
  /** 404 or 410. */
  | 'not-found'
  /** Another 4xx. */
  | 'client-error'
  | 'server-error'
  /** A page that began well and did not end: its document has no end, or a part of it failed. */
  | 'incomplete';

/** The outcomes that say the build does not serve the path as it should. */
export const FAILED_OUTCOMES: ReadonlySet<Outcome> = new Set(['incomplete', 'server-error']);

export interface InspectedAnswer {
  /** Which request this answers: anonymous, or a browser's navigation. */
  readonly request: string;
  readonly status: number;
  readonly outcome: Outcome;
  /** Why, where the status alone does not say it. */
  readonly why: string | undefined;
  /** How long the body was. */
  readonly bytes: number;
  /** `x-nextjs-cache`, as Next.js said it; `unknown` where it did not. */
  readonly nextCache: string;
  readonly edge: EdgeAccount;
  readonly cacheControl: string | undefined;
  readonly age: string | undefined;
  /** A redirect's target, as the answer named it: never followed. */
  readonly location: string | undefined;
  readonly serverTiming: string | undefined;
  /** How long the answer took to begin and to end, as asked from here. */
  readonly headersMs: number;
  readonly totalMs: number;
}

/** What each decision the edge names is, in words. */
const DECISIONS: Readonly<Record<string, string>> = {
  shell: "composed the page from the build's stored shell",
  'static-page': 'served a page the build stored whole',
  static: 'served a file of the build from storage',
  passthrough: 'handed the request to the Function, and passed its answer on',
  segment: 'served a prefetch segment the build stored',
  image: 'served an optimized image',
  gate: 'answered through a route gate',
  error: 'answered with an error of its own',
};

/** Each `key=value` part of the edge's header after its first, by key. */
function partsOf(raw: string): ReadonlyMap<string, string> {
  const parts = new Map<string, string>();
  for (const part of raw.split(';').slice(1)) {
    const at = part.indexOf('=');
    if (at > 0) {
      parts.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
    }
  }
  return parts;
}

/** The edge's account of an answer, read from its header alone. */
export function edgeAccountOf(raw: string | null | undefined): EdgeAccount {
  if (raw === null || raw === undefined || raw.trim() === '') {
    return {
      decision: 'unknown',
      meaning: 'unknown: the answer carries no account of the edge',
      reason: undefined,
      source: undefined,
      raw: undefined,
    };
  }
  const decision = raw.split(';', 1)[0]?.trim() ?? '';
  const parts = partsOf(raw);
  const known = Object.hasOwn(DECISIONS, decision) ? DECISIONS[decision] : undefined;
  return {
    decision: decision === '' ? 'unknown' : decision,
    meaning: known ?? 'unknown: a decision this version of upwind does not name',
    reason: parts.get('reason'),
    source: parts.get('src'),
    raw,
  };
}

const STATUS = {
  redirect: 300,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  gone: 410,
  serverError: 500,
} as const;

/** What the status alone says. */
function outcomeOfStatus(status: number): Outcome {
  if (status >= STATUS.serverError) {
    return 'server-error';
  }
  if (status === STATUS.unauthorized || status === STATUS.forbidden) {
    return 'refused';
  }
  if (status === STATUS.notFound || status === STATUS.gone) {
    return 'not-found';
  }
  if (status >= STATUS.badRequest) {
    return 'client-error';
  }
  return status >= STATUS.redirect ? 'redirect' : 'answered';
}

/**
 * What an answer comes to. A 200 is sent before a page is finished: a document that never ends, one
 * the edge had to close, or a part React marked as failed (`document.ts`), is a page that did not
 * work, whatever its status.
 */
function outcomeOf(
  status: number,
  document: DocumentReading | undefined,
): Pick<InspectedAnswer, 'outcome' | 'why'> {
  const outcome = outcomeOfStatus(status);
  if (outcome !== 'answered' || document === undefined) {
    return { outcome, why: undefined };
  }
  if (document.recovered) {
    return {
      outcome: 'incomplete',
      why: 'the page began from its stored shell, and the server never finished it: the browser is told to load it again',
    };
  }
  if (document.failedParts > 0) {
    const parts = document.failedParts === 1 ? 'a part' : `${String(document.failedParts)} parts`;
    return {
      outcome: 'incomplete',
      why: `${parts} of the page failed on the server once it had begun: the browser is left to render it`,
    };
  }
  return document.ended
    ? { outcome, why: undefined }
    : { outcome: 'incomplete', why: 'the document does not end with </html>: it was cut short' };
}

/** One answer, read from its headers, what was read of its body, and the times it took. */
export function answerOf(input: {
  readonly request: string;
  readonly status: number;
  readonly headers: Headers;
  readonly bytes: number;
  readonly document: DocumentReading | undefined;
  readonly headersMs: number;
  readonly totalMs: number;
}): InspectedAnswer {
  const { headers } = input;
  return {
    request: input.request,
    status: input.status,
    ...outcomeOf(input.status, input.document),
    bytes: input.bytes,
    nextCache: headers.get(NEXT_CACHE_HEADER) ?? 'unknown',
    edge: edgeAccountOf(headers.get(EDGE_HEADER)),
    cacheControl: headers.get('cache-control') ?? undefined,
    age: headers.get('age') ?? undefined,
    location: headers.get('location') ?? undefined,
    serverTiming: headers.get('server-timing') ?? undefined,
    headersMs: input.headersMs,
    totalMs: input.totalMs,
  };
}

/**
 * What a run reports of its answers: how many there were and the class of each status, which its
 * exit code does not say.
 */
export function answerProperties(answers: readonly (InspectedAnswer | string)[]): Properties {
  const heard = answers.filter((answer) => typeof answer !== 'string');
  const classes = heard.map(({ status }) => `${String(status).slice(0, 1)}xx`);
  return {
    answer_count: heard.length,
    unanswered_count: answers.length - heard.length,
    answer_status_classes: [...new Set(classes)].toSorted((a, b) => a.localeCompare(b)),
  };
}

/** Each outcome but an answer, as it is said beside its status. */
const WORDS: Readonly<Record<Outcome, string>> = {
  answered: '',
  redirect: ', a redirect',
  refused: ', refused: what is behind the sign-in was not seen',
  'not-found': ', not found: the build serves no page here',
  'client-error': ', refused as a bad request',
  'server-error': ', an error of the server',
  incomplete: ', and the page is not whole',
};

/** An answer, as the lines `upwind inspect` prints for it. */
export function describeAnswer(answer: InspectedAnswer): string[] {
  const { edge } = answer;
  const why = answer.why === undefined ? '' : ` — ${answer.why}`;
  const lines = [
    `${answer.request}: ${String(answer.status)}${WORDS[answer.outcome]}${why}`,
    `  Next.js cache (x-nextjs-cache): ${answer.nextCache}`,
    `  Upwind edge: ${edge.decision} — ${edge.meaning}`,
    `  edge reason: ${edge.reason ?? 'unknown'}`,
    `  edge cache source: ${edge.source ?? 'unknown'}`,
  ];
  if (answer.cacheControl !== undefined) {
    lines.push(`  cache-control: ${answer.cacheControl}`);
  }
  if (answer.age !== undefined) {
    lines.push(`  age: ${answer.age}`);
  }
  if (answer.location !== undefined) {
    lines.push(`  location: ${answer.location} (not followed)`);
  }
  if (answer.serverTiming !== undefined) {
    lines.push(`  server-timing: ${answer.serverTiming}`);
  }
  lines.push(
    `  time: ${String(Math.round(answer.headersMs))} ms to the headers, ${String(Math.round(answer.totalMs))} ms to the last byte (${String(answer.bytes)} bytes), asked on this machine`,
  );
  return lines;
}

/**
 * Why a path cannot be inspected; nothing where it can. Only a path of the site served here: from
 * `/`, never `//` or a backslash — which a URL reads as another host, `/\\example.com` among them —
 * and printable ASCII, as a check's path is.
 */
export function refusalOfPath(path: string): string | undefined {
  if (!/^\/[\u{21}-\u{7E}]*$/u.test(path) || path.startsWith('//') || path.includes('\\')) {
    return `\`upwind inspect\` asks a path of the build served here, from "/" — not ${path.startsWith('http') ? 'a URL' : 'that'}`;
  }
  return undefined;
}
