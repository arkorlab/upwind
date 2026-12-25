/** Shared by the Function build and the development loader; no transport runs at build time. */
export const WEBSOCKET_RESPONSE_SYMBOL = 'upwind.websocket-response@1';

const COOKIE_MARK = 'No response is returned from route handler';
const SEND_MARKS = ['x-middleware-set-cookie', 'proxy-authenticate', 'originalResponse'];
/** Where the serializer copies the status over, the text straight off the response. */
const STATUS =
  /(?<![\w$.])(?<node>[\w$]+)\.statusCode\s*=\s*(?<response>[\w$]+)\.status\s*[,;]\s*\k<node>\.statusMessage\s*=\s*\k<response>\.statusText/gu;
/** The same, the text read into a variable first, as the 16.6 canaries write it. */
const STATUS_TEXT_READ =
  /(?<![\w$.])(?<node>[\w$]+)\.statusCode\s*=\s*(?<response>[\w$]+)\.status\s*;\s*(?:const|let)\s+[\w$]+\s*=\s*\k<response>\.statusText\s*;/gu;

/** The declaration alone, or the first of several a minifier joined into one. */
const ORIGINAL =
  /(?:const|let)\s*\{\s*originalResponse(?:\s*:\s*[\w$]+)?\s*\}\s*=\s*(?<node>[\w$]+)\s*[,;]/gu;
/** What the body is read into or tested by, right after that: a variable of its own, or an `if`. */
const BODY_READ = /^(?:if\s*\(\s*|(?:(?:const|let)\s+)?[\w$]+\s*=\s*)/u;
/** The same, further on: from canary 35, 16.6 takes `originalResponse` ahead of the status. */
const BODY_TAKEN = /(?<![\w$.])(?:const|let)\s+[\w$]+\s*=\s*(?<response>[\w$]+)\.body\s*[,;]/uy;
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

/** Where the body of `response` is read into a variable, in the block that `from` is in. */
function bodyTakenAfter(source: string, from: number, response: string): number | undefined {
  let depth = 0;
  for (let at = from; at < source.length && depth >= 0; at += 1) {
    if (source[at] === '{') depth += 1;
    else if (source[at] === '}') depth -= 1;
    BODY_TAKEN.lastIndex = at;
    if (depth === 0 && BODY_TAKEN.exec(source)?.groups?.['response'] === response) return at;
  }
  return undefined;
}

/**
 * The serializers of `source`. A status copied over is not one by itself: 16.6 also copies that of
 * a response it answers without a body to stream, which no upgrade is.
 */
function serializersIn(source: string): readonly Serializer[] {
  const declarations = [...source.matchAll(ORIGINAL)];
  const statuses = [...source.matchAll(STATUS), ...source.matchAll(STATUS_TEXT_READ)];
  return statuses
    .flatMap((status): readonly Serializer[] => {
      const node = status.groups?.['node'];
      const response = status.groups?.['response'];
      if (node === undefined || response === undefined) return [];
      const taken = declarations.filter(({ groups }) => groups?.['node'] === node);
      const after = taken.find(({ index }) => index > status.index);
      if (after !== undefined && sendsBodyAfter(source, after, response)) {
        return [{ index: after.index, node, response }];
      }
      const index = taken.some((declaration) => declaration.index < status.index)
        ? bodyTakenAfter(source, status.index + status[0].length, response)
        : undefined;
      return index === undefined ? [] : [{ index, node, response }];
    })
    .toSorted((a, b) => a.index - b.index);
}

export function isWebSocketResponseBridgeSource(source: string): boolean {
  return hasSend(source) || hasCookies(source);
}

/**
 * Keep a native upgrade out of Node's HTTP serializer, after Next has merged response headers.
 * The callback belongs to this ServerResponse, so concurrent requests never share a handoff.
 * Cookie merging must keep the same socket before the response reaches that callback.
 */
export function webSocketResponseBridge(source: string): {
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
      const handOff =
        `if(${response}.status===101&&${response}.webSocket!=null){` +
        `const send=${node}.originalResponse[Symbol.for(${JSON.stringify(WEBSOCKET_RESPONSE_SYMBOL)})];` +
        'if(typeof send!=="function")throw new Error("WebSocket responses require an upgrade transport");' +
        `return send(${response});}`;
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
