/** Shared by the Function build and the development loader; no transport runs at build time. */
export const WEBSOCKET_RESPONSE_SYMBOL = 'upwind.websocket-response@1';

const COOKIE_MARK = 'No response is returned from route handler';
const SEND_MARKS = ['x-middleware-set-cookie', 'originalResponse'];
/** The headers the serializer lets repeat, next to each other as only it lists them. */
const REPEATED_HEADERS = /(["'])www-authenticate\1\s*,\s*(["'])proxy-authenticate\2/u;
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
const BODY = /^(?<response>[\w$]+)\.body(?![\w$])/u;
const COOKIE_RESPONSE =
  /new Response\((?<response>[\w$]+)\.body,\s*\{\s*status:\s*\k<response>\.status,\s*statusText:\s*\k<response>\.statusText,\s*headers(?:\s*:\s*[\w$]+)?\s*\}\)/gu;

/** Next.js's response serializer, where it is about to send `response` through `node`. */
interface Serializer {
  readonly index: number;
  readonly node: string;
  readonly response: string;
}

function hasSend(source: string): boolean {
  return SEND_MARKS.every((mark) => source.includes(mark)) && REPEATED_HEADERS.test(source);
}

function hasCookies(source: string): boolean {
  return source.includes(COOKIE_MARK) && source.includes('mutableCookies');
}

/** The response whose body is read next to `declaration`: the one the serializer goes on to send. */
function sentAfter(source: string, declaration: RegExpExecArray): string | undefined {
  let next = source.slice(declaration.index + declaration[0].length).trimStart();
  while (next.startsWith('//')) {
    const end = next.indexOf('\n');
    if (end === -1) return undefined;
    next = next.slice(end + 1).trimStart();
  }
  return BODY.exec(next.replace(BODY_READ, ''))?.groups?.['response'];
}

/**
 * The copies of the serializer: each takes `originalResponse` off a response it has copied a status
 * onto, and sends the body of the one the status came from. They are found from that end because the
 * other is not Next.js's alone: a chunk several routes share holds the application's modules too, and
 * a handler that answers with a `fetch` copies a status over in the very same words.
 */
function serializersIn(source: string): readonly Serializer[] {
  const statuses = [...source.matchAll(STATUS), ...source.matchAll(STATUS_TEXT_READ)];
  return [...source.matchAll(ORIGINAL)].flatMap((declaration) => {
    const { index } = declaration;
    const node = declaration.groups?.['node'];
    const response = sentAfter(source, declaration);
    if (node === undefined || response === undefined) return [];
    const copied = statuses.some(
      ({ groups, index: at }) =>
        at < index && groups?.['node'] === node && groups['response'] === response,
    );
    return copied ? [{ index, node, response }] : [];
  });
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
