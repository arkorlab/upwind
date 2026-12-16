/**
 * What of an error leaves the machine: its kind, the Node.js code it carries, and the frames of its
 * stack that are public code — upwind's own, and Next.js's and React's — and nothing else.
 *
 * Never its message. A message says whatever its writer put in it, and a command's errors are written
 * about the developer's project: its name, its hostnames, a value from its configuration, a package
 * of its own. No redaction can be trusted to find all of those, so none is attempted; which error it
 * was is said instead by where it was thrown, which the frames of upwind's own code show. Next.js's
 * telemetry sends error codes and no messages for the same reason.
 *
 * Every other frame is left out entirely, not shortened: a file of the project's own, or of a package
 * in its `node_modules` that is not one of the public ones named here, has a name that is the
 * project's.
 */

/** How many frames of a stack, and how many causes of an error, are kept. */
const MAX_FRAMES = 30;
const MAX_CAUSES = 4;

/** The packages whose frames are kept: upwind's own, and the framework it runs. */
const OWN_PACKAGES: readonly string[] = [
  'node_modules/upwind/',
  'node_modules/create-upwind/',
  'node_modules/@stayingupwind/',
];
const PUBLIC_PACKAGES: readonly string[] = [
  ...OWN_PACKAGES,
  'node_modules/next/',
  'node_modules/react/',
  'node_modules/react-dom/',
];

/** The kinds of error JavaScript and Node.js define; any other is a class someone named. */
const KNOWN_TYPES: ReadonlySet<string> = new Set([
  'AbortError',
  'AggregateError',
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'SystemError',
  'TimeoutError',
  'TypeError',
  'URIError',
  'ZodError',
]);

/** `ENOENT`, `ERR_MODULE_NOT_FOUND`: a code Node.js or a library defines, not a sentence. */
const CODE = /^[A-Z][\dA-Z_]{1,63}$/u;

const NODE_MODULES = 'node_modules/';

/** One frame of a stack, as PostHog's error tracking reads a frame it is not asked to resolve. */
export interface Frame {
  readonly platform: 'custom';
  readonly lang: 'javascript';
  readonly function: string;
  readonly filename: string;
  readonly lineno: number | undefined;
  readonly colno: number | undefined;
  readonly in_app: boolean;
  readonly resolved: true;
}

/** Where a frame's file is, if it is one that may be named: a public package's path, or Node.js's. */
function publicFile(
  location: string,
): { readonly filename: string; readonly inApp: boolean } | undefined {
  const file = location.startsWith('file://') ? location.slice('file://'.length) : location;
  if (file.startsWith('node:')) {
    return { filename: file, inApp: false };
  }
  const normalized = file.replaceAll('\\', '/');
  const at = normalized.lastIndexOf(NODE_MODULES);
  if (at === -1) {
    return undefined;
  }
  const published = normalized.slice(at);
  if (PUBLIC_PACKAGES.every((prefix) => !published.startsWith(prefix))) {
    return undefined;
  }
  return {
    filename: published,
    inApp: OWN_PACKAGES.some((prefix) => published.startsWith(prefix)),
  };
}

/** `    at name (file:1:2)`, `    at file:1:2` and `    at async name (file:1:2)`, read by hand. */
function parseFrame(line: string): Frame | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('at ')) {
    return undefined;
  }
  let body = trimmed.slice('at '.length);
  let name = '<anonymous>';
  const open = body.lastIndexOf(' (');
  if (open !== -1 && body.endsWith(')')) {
    name = body.slice(0, open);
    body = body.slice(open + ' ('.length, -1);
  }
  // `file:line:column`, read from the right: a Windows path has a colon of its own, after its drive.
  const parts = body.split(':');
  const column = Number(parts.pop());
  const row = Number(parts.pop());
  const numbered = Number.isSafeInteger(column) && Number.isSafeInteger(row) && parts.length > 0;
  const file = publicFile(numbered ? parts.join(':') : body);
  if (file === undefined) {
    return undefined;
  }
  return {
    platform: 'custom',
    lang: 'javascript',
    function: name.startsWith('async ') ? name.slice('async '.length) : name,
    filename: file.filename,
    lineno: numbered ? row : undefined,
    colno: numbered ? column : undefined,
    in_app: file.inApp,
    resolved: true,
  };
}

/** The public frames of a stack, outermost first and the failing one last, as PostHog orders them. */
export function framesOf(stack: string | undefined): Frame[] {
  if (stack === undefined) {
    return [];
  }
  const frames = stack
    .split('\n')
    .map((line) => parseFrame(line))
    .filter((frame): frame is Frame => frame !== undefined)
    .slice(0, MAX_FRAMES);
  return frames.toReversed();
}

export interface ExceptionEntry {
  readonly type: string;
  /** What PostHog shows as the error's message: its kind and code, never what it said. */
  readonly value: string;
  readonly code: string | undefined;
  readonly mechanism: {
    readonly type: 'generic';
    readonly handled: boolean;
    readonly synthetic: boolean;
  };
  readonly stacktrace: { readonly type: 'raw'; readonly frames: readonly Frame[] };
}

/** An error's kind, where it is one JavaScript or Node.js defines. */
export function errorType(error: unknown): string {
  if (!(error instanceof Error)) {
    return typeof error;
  }
  return KNOWN_TYPES.has(error.name) ? error.name : 'OtherError';
}

function entryOf(error: unknown, handled: boolean): ExceptionEntry {
  const type = errorType(error);
  if (!(error instanceof Error)) {
    return {
      type,
      value: type,
      code: undefined,
      mechanism: { type: 'generic', handled, synthetic: true },
      stacktrace: { type: 'raw', frames: [] },
    };
  }
  const raw = (error as Error & { readonly code?: unknown }).code;
  const code = typeof raw === 'string' && CODE.test(raw) ? raw : undefined;
  return {
    type,
    value: code === undefined ? type : `${type} (${code})`,
    code,
    mechanism: { type: 'generic', handled, synthetic: false },
    stacktrace: { type: 'raw', frames: framesOf(error.stack) },
  };
}

/** The error and the errors it was caused by, outermost first, as `$exception_list` holds them. */
export function exceptionList(error: unknown, handled: boolean): ExceptionEntry[] {
  const entries: ExceptionEntry[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null && entries.length <= MAX_CAUSES) {
    entries.push(entryOf(current, handled));
    current = current instanceof Error ? current.cause : undefined;
  }
  return entries;
}
