/** Shared by the Function build and the development loader; no transport runs at build time. */
export const WEBSOCKET_RESPONSE_SYMBOL = 'upwind.websocket-response@1';

/** An in-process render can take Next's merged response without a Node stream in between. */
export const CAPTURE_GET_SYMBOL = 'upwind.capture-get@1';

const COOKIE_MARK = 'No response is returned from route handler';
const SEND_MARKS = ['x-middleware-set-cookie', 'proxy-authenticate', 'originalResponse'];
/** Where the serializer copies the status over, the text straight off the response. */
const STATUS =
  /(?<![\w$.])(?<node>[\w$]+)\.statusCode\s*=\s*(?<response>[\w$]+)\.status\s*[,;]\s*\k<node>\.statusMessage\s*=\s*\k<response>\.statusText/gu;
/** The same, the text read into a variable first, as the 16.6 canaries write it. */
const STATUS_TEXT_READ =
  /(?<![\w$.])(?<node>[\w$]+)\.statusCode\s*=\s*(?<response>[\w$]+)\.status\s*;\s*(?:const|let)\s+[\w$]+\s*=\s*\k<response>\.statusText\s*;/gu;

/** `originalResponse` as it is declared: alone, or among others a minifier joined into one. */
const ORIGINAL = /\{\s*originalResponse(?:\s*:\s*[\w$]+)?\s*\}\s*=\s*(?<node>[\w$]+)\s*[,;]/gu;
/** What it stands behind where it is the first of them, so that a statement can go ahead of it. */
const DECLARES = /(?:const|let)\s*$/u;
/** What the body is read into or tested by, right after that: a variable of its own, or an `if`. */
const BODY_READ = /^(?:if\s*\(\s*|(?:(?:const|let)\s+)?[\w$]+\s*=\s*)/u;
/** The same, further on: from canary 35, 16.6 takes `originalResponse` ahead of the status. */
const BODY_TAKEN = /(?<![\w$.])(?:const|let)\s+[\w$]+\s*=\s*(?<response>[\w$]+)\.body\s*[,;]/gu;
const COOKIE_RESPONSE =
  /new Response\((?<response>[\w$]+)\.body,\s*\{\s*status:\s*\k<response>\.status,\s*statusText:\s*\k<response>\.statusText,\s*headers(?:\s*:\s*[\w$]+)?\s*\}\)/gu;

function hasSend(source: string): boolean {
  return SEND_MARKS.every((mark) => source.includes(mark));
}

function hasCookies(source: string): boolean {
  return source.includes(COOKIE_MARK) && source.includes('mutableCookies');
}

/** Next.js's response serializer, where it has merged the headers and goes on to send the body. */
interface Serializer {
  readonly index: number;
  readonly node: string;
  readonly response: string;
}

/** The destructured response must be the one whose body the serializer sends next. */
function sendsBodyAfter(source: string, declaration: RegExpExecArray, response: string): boolean {
  let next = source.slice(declaration.index + declaration[0].length).trimStart();
  while (next.startsWith('//')) {
    const end = next.indexOf('\n');
    if (end === -1) return false;
    next = next.slice(end + 1).trimStart();
  }
  return next.replace(BODY_READ, '').startsWith(`${response}.body`);
}

/** What is left of the block that `from` is in. */
function restOfBlock(source: string, from: number): string {
  let depth = 0;
  for (let at = from; at < source.length; at += 1) {
    if (source[at] === '{') depth += 1;
    else if (source[at] === '}') depth -= 1;
    if (depth < 0) return source.slice(from, at);
  }
  return source.slice(from);
}

/** Whether `node` has its `originalResponse` taken ahead of `at`, in a block that goes on to it. */
function isTakenAhead(source: string, node: string, at: number): boolean {
  for (const declaration of source.slice(0, at).matchAll(ORIGINAL)) {
    const from = declaration.index + declaration[0].length;
    const reaches = from + restOfBlock(source, from).length > at;
    if (reaches && declaration.groups?.['node'] === node) return true;
  }
  return false;
}

/** Where the body of `response` is read into a variable, in the block `rest` is left of. */
function bodyTakenIn(rest: string, response: string): number | undefined {
  for (const { groups, index } of rest.matchAll(BODY_TAKEN)) {
    const before = rest.slice(0, index);
    const isInside = before.split('{').length > before.split('}').length;
    if (!isInside && groups?.['response'] === response) return index;
  }
  return undefined;
}

/**
 * The serializer that copies `status`, if one does. A status is copied elsewhere too: only Next.js
 * takes `originalResponse` off what it copies it onto. Where it does and the body is not found, the
 * build is refused, even beside a serializer that is known: the routes of this one would lose their
 * sockets, and nothing would say so.
 */
function serializerOf(source: string, status: RegExpExecArray): Serializer | undefined {
  const node = status.groups?.['node'];
  const response = status.groups?.['response'];
  if (node === undefined || response === undefined) return undefined;
  const from = status.index + status[0].length;
  const rest = restOfBlock(source, from);
  const declarations = [...rest.matchAll(ORIGINAL)];
  const taken = declarations.find(({ groups }) => groups?.['node'] === node);
  const start = rest.slice(0, taken?.index ?? 0).search(DECLARES);
  if (taken !== undefined && start !== -1 && sendsBodyAfter(rest, taken, response)) {
    return { index: from + start, node, response };
  }
  const isAhead = isTakenAhead(source, node, status.index);
  if (taken === undefined && !isAhead) return undefined;
  const body = isAhead ? bodyTakenIn(rest, response) : undefined;
  if (body !== undefined) return { index: from + body, node, response };
  // The fast path of 16.6, from canary 35: it holds what it sends, with no stream, as no upgrade is.
  if (rest.includes(`${response}.rawBody`)) return undefined;
  throw new Error('websocket-response-bridge: unsupported Next response serializer');
}

function serializersIn(source: string): readonly Serializer[] {
  return [...source.matchAll(STATUS), ...source.matchAll(STATUS_TEXT_READ)]
    .map((status) => serializerOf(source, status))
    .filter((serializer) => serializer !== undefined)
    .toSorted((a, b) => a.index - b.index);
}

export function isWebSocketResponseBridgeSource(source: string): boolean {
  return hasSend(source) || hasCookies(source);
}

/** Only a synthetic GET installs this method. A response already writing to Node must finish there. */
function captureBody(node: string, response: string): string {
  const key = `Symbol.for(${JSON.stringify(CAPTURE_GET_SYMBOL)})`;
  const res = `${node}.originalResponse`;
  return (
    `if(Object.hasOwn(${res},${key})&&!${res}.headersSent&&!${res}.destroyed)` +
    `return ${res}[${key}](${response});`
  );
}

/**
 * Keep a native upgrade out of Node's HTTP serializer, after Next has merged response headers.
 * The callback belongs to this ServerResponse, so concurrent requests never share a handoff.
 * Cookie merging must keep the same socket before the response reaches that callback.
 * A Function can also take a static GET here, leaving the earlier raw-body path intact.
 */
export function webSocketResponseBridge(
  source: string,
  options?: { readonly captureGet: true },
): {
  readonly contents: string;
  readonly edits: number;
} {
  let contents = source;
  let edits = 0;
  if (hasSend(source)) {
    const serializers = serializersIn(source);
    if (serializers.length === 0) {
      throw new Error('websocket-response-bridge: unsupported Next response serializer');
    }
    for (const { index, node, response } of serializers.toReversed()) {
      const get = options?.captureGet === true ? captureBody(node, response) : '';
      const handOff =
        `if(${response}.status===101&&${response}.webSocket!=null){` +
        `const send=${node}.originalResponse[Symbol.for(${JSON.stringify(WEBSOCKET_RESPONSE_SYMBOL)})];` +
        'if(typeof send!=="function")throw new Error("WebSocket responses require an upgrade transport");' +
        `return send(${response});}${get}`;
      contents = contents.slice(0, index) + handOff + contents.slice(index);
    }
    edits += serializers.length;
  }
  if (hasCookies(source)) {
    let cookies = 0;
    contents = contents.replaceAll(COOKIE_RESPONSE, (match: string, ...args: unknown[]) => {
      const groups = args.at(-1) as { readonly response: string };
      cookies += 1;
      return match.replace(/\}\)$/u, () => `,webSocket:${groups.response}.webSocket})`);
    });
    const expected = source.split(COOKIE_MARK).length - 1;
    if (cookies !== expected) {
      throw new Error(
        `websocket-response-bridge: expected ${String(expected)} cookie response(s), found ${String(cookies)}`,
      );
    }
    edits += cookies;
  }
  return { contents, edits };
}
