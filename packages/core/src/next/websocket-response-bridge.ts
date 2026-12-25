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
const BODY = /^(?<response>[\w$]+)\.body(?![\w$])/u;
const COOKIE_RESPONSE =
  /new Response\((?<response>[\w$]+)\.body,\s*\{\s*status:\s*\k<response>\.status,\s*statusText:\s*\k<response>\.statusText,\s*headers(?:\s*:\s*[\w$]+)?\s*\}\)/gu;

function hasSend(source: string): boolean {
  return SEND_MARKS.every((mark) => source.includes(mark));
}

function hasCookies(source: string): boolean {
  return source.includes(COOKIE_MARK) && source.includes('mutableCookies');
}

/** The response whose body comes right after the declaration, as it does in the serializer alone. */
function responseSentAfter(source: string, declaration: RegExpExecArray): string | undefined {
  let next = source.slice(declaration.index + declaration[0].length).trimStart();
  while (next.startsWith('//')) {
    const end = next.indexOf('\n');
    if (end === -1) return undefined;
    next = next.slice(end + 1).trimStart();
  }
  return BODY.exec(next.replace(BODY_READ, ''))?.groups?.['response'];
}

interface Insertion {
  readonly index: number;
  readonly text: string;
}

/**
 * Where each serializer hands a native upgrade off: ahead of the declaration it reaches Node's
 * response by, the status and the headers copied over already.
 *
 * Found from the declaration back to the status, not from each status on: a chunk holds the
 * application's libraries as well, and one that keeps a response's status on an object of its own
 * writes the same two assignments. Slack's client does for the error it throws, and a build that took
 * them for a serializer it cannot read refused every Route Handler that imports it.
 */
function handoffs(source: string): Insertion[] {
  const statuses = [...source.matchAll(STATUS), ...source.matchAll(STATUS_TEXT_READ)];
  const insertions: Insertion[] = [];
  for (const declaration of source.matchAll(ORIGINAL)) {
    const node = declaration.groups?.['node'];
    const response = responseSentAfter(source, declaration);
    if (node === undefined || response === undefined) continue;
    const copied = statuses.some(
      ({ index, groups }) =>
        index < declaration.index && groups?.['node'] === node && groups['response'] === response,
    );
    if (!copied) {
      throw new Error('websocket-response-bridge: unsupported Next response serializer');
    }
    insertions.push({
      index: declaration.index,
      text:
        `if(${response}.status===101&&${response}.webSocket!=null){` +
        `const send=${node}.originalResponse[Symbol.for(${JSON.stringify(WEBSOCKET_RESPONSE_SYMBOL)})];` +
        'if(typeof send!=="function")throw new Error("WebSocket responses require an upgrade transport");' +
        `return send(${response});}`,
    });
  }
  if (insertions.length === 0) {
    throw new Error('websocket-response-bridge: Next response serializer was not found');
  }
  return insertions;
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
    const insertions = handoffs(source);
    for (const insertion of insertions.toReversed()) {
      contents =
        contents.slice(0, insertion.index) + insertion.text + contents.slice(insertion.index);
    }
    edits += insertions.length;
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
