/**
 * What of an error leaves the machine: its kind and its message with everything that could name a
 * person, a project or a secret taken out, and the frames of its stack that are upwind's own or a
 * published package's.
 *
 * A message is read word by word rather than matched as a whole, so nothing here is a pattern whose
 * worst case depends on the message: a word that is a path, a URL, an address or something shaped
 * like a key is replaced by what it is, and every other word is kept. Paths into `node_modules` keep
 * the part from there on, which names public code and is what makes a report from inside Next.js
 * worth reading; every other path is `<path>`, however harmless it looks.
 */

/** Where a message is cut, after redaction. */
const MAX_MESSAGE = 500;
/** How many frames of a stack, and how many causes of an error, are kept. */
const MAX_FRAMES = 30;
const MAX_CAUSES = 4;

/** A hex string this long is an ID of something: an account, a deployment, a commit. */
const MIN_HEX_ID = 16;
/** A word this long, of letters and digits mixed, is treated as a credential. */
const MIN_SECRET = 24;

const SEPARATOR = /(\s+|["'(),;<>[\]`{}])/u;
const HEX = /^[\da-f]+$/iu;
const SECRET_SHAPE = /^[\w+./=-]+$/u;
const HAS_DIGIT = /\d/u;
const HAS_LETTER = /[a-z]/iu;
const EMAIL = /^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/u;
const DRIVE = /^[a-z]:[/\\]/iu;
/** A scoped package's name, which has a slash in it and is not a path. */
const SCOPED_PACKAGE = /^@[\w.-]+\/[\w.-]+$/u;
/** Paths every project has, which say nothing about this one and a lot about the failure. */
const KEPT_PREFIXES: readonly string[] = ['.arkor/', '.next/', '/__upwind', 'node_modules/'];

const NODE_MODULES = 'node_modules/';

/** The part of a path from its last `node_modules/` on, or nothing for a path that has none. */
function packagePath(word: string): string | undefined {
  const normalized = word.replaceAll('\\', '/');
  const at = normalized.lastIndexOf(NODE_MODULES);
  return at === -1 ? undefined : normalized.slice(at);
}

function isPathLike(word: string): boolean {
  return (
    word.includes('/') ||
    word.includes('\\') ||
    DRIVE.test(word) ||
    word.startsWith('~') ||
    word.startsWith('file:')
  );
}

function redactWord(word: string): string {
  if (word === '' || SEPARATOR.test(word)) {
    return word;
  }
  if (word.includes('://')) {
    return '<url>';
  }
  if (EMAIL.test(word)) {
    return '<email>';
  }
  if (SCOPED_PACKAGE.test(word) || KEPT_PREFIXES.some((prefix) => word.startsWith(prefix))) {
    return word;
  }
  if (isPathLike(word)) {
    return packagePath(word) ?? '<path>';
  }
  if (word.length >= MIN_HEX_ID && HEX.test(word)) {
    return '<id>';
  }
  if (
    word.length >= MIN_SECRET &&
    SECRET_SHAPE.test(word) &&
    HAS_DIGIT.test(word) &&
    HAS_LETTER.test(word)
  ) {
    return '<secret>';
  }
  return word;
}

/** A message with nothing in it that names anyone, cut to a length an event can carry. */
export function redactMessage(message: string): string {
  const redacted = message
    .split(SEPARATOR)
    .map((word) => redactWord(word))
    .join('');
  return redacted.length > MAX_MESSAGE ? `${redacted.slice(0, MAX_MESSAGE)}…` : redacted;
}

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

/** The packages whose frames are this project's own code. */
const OWN_PACKAGES: readonly string[] = [
  'node_modules/upwind/',
  'node_modules/create-upwind/',
  'node_modules/@stayingupwind/',
];

function frameFile(location: string): { readonly filename: string; readonly inApp: boolean } {
  const file = location.startsWith('file://') ? location.slice('file://'.length) : location;
  if (file.startsWith('node:') || !isPathLike(file)) {
    return { filename: file, inApp: false };
  }
  const published = packagePath(file);
  if (published !== undefined) {
    return {
      filename: published,
      inApp: OWN_PACKAGES.some((prefix) => published.startsWith(prefix)),
    };
  }
  // Anything else is the project's own code, or this repository's sources: the file's name is kept,
  // since a stack of `<path>` says nothing, and where it is on this machine is not.
  const name = file.replaceAll('\\', '/').split('/').at(-1) ?? '';
  return { filename: `<path>/${name}`, inApp: false };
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
  const location = numbered ? parts.join(':') : body;
  const { filename, inApp } = frameFile(location);
  return {
    platform: 'custom',
    lang: 'javascript',
    function: name.startsWith('async ') ? name.slice('async '.length) : name,
    filename,
    lineno: numbered ? row : undefined,
    colno: numbered ? column : undefined,
    in_app: inApp,
    resolved: true,
  };
}

/** The frames of a stack, outermost first and the failing one last, as PostHog orders them. */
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
  readonly value: string;
  readonly code: string | undefined;
  readonly mechanism: {
    readonly type: 'generic';
    readonly handled: boolean;
    readonly synthetic: boolean;
  };
  readonly stacktrace: { readonly type: 'raw'; readonly frames: readonly Frame[] };
}

function entryOf(error: unknown, handled: boolean): ExceptionEntry {
  if (error instanceof Error) {
    const code = (error as Error & { readonly code?: unknown }).code;
    return {
      type: error.name === 'Error' ? error.constructor.name : error.name,
      value: redactMessage(error.message),
      code: typeof code === 'string' ? code : undefined,
      mechanism: { type: 'generic', handled, synthetic: false },
      stacktrace: { type: 'raw', frames: framesOf(error.stack) },
    };
  }
  return {
    type: typeof error,
    value: redactMessage(String(error)),
    code: undefined,
    mechanism: { type: 'generic', handled, synthetic: true },
    stacktrace: { type: 'raw', frames: [] },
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
