import { once } from 'node:events';
import http from 'node:http';

import { BROWSER_NAVIGATION } from '@stayingupwind/local';

/**
 * One request asked of several servers alike, and what tells their answers apart: with `node:http`,
 * since `fetch` sends neither `Host` nor the `Sec-Fetch-*` a browser's navigation names itself by, and
 * the edge answers a stored page to a browser alone.
 */

/** A request as the fixture lists it (`fixtures/next-parity/asks.js`). */
export interface Ask {
  readonly path: string;
  /** Who asks: a browser that opens it, any other client, or the Pages Router's for a page's props. */
  readonly as: 'browser' | 'command' | 'props';
  readonly host?: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** What of an answer a visitor, a browser or the client's router goes by. */
interface Answer {
  readonly status: number;
  readonly location: string;
  readonly type: string;
  /** The page's heading; the beginning of anything else. */
  readonly says: string;
  readonly cookies: string;
  readonly headers: string;
}

const REQUEST_MS = 30_000;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_REDIRECTS = 300;
const HTTP_ERRORS = 400;
/** How much of a body that is no page is compared, and told where it differs. */
const EXCERPT = 160;
const HEADING = /<h1(?: [^<>]*)?>/u;
/** What React puts between two parts of a text. */
const TEXT_SEPARATOR = '<!-- -->';
const HTML = 'text/html';
const MATCHED_PATH = 'x-nextjs-matched-path';
/** Named for the fixture's own headers, and for those of Next.js its client's router goes by. */
const OWN_PREFIX = 'x-parity-';
const COMPARED: ReadonlySet<string> = new Set([
  'allow',
  'content-encoding',
  'content-security-policy',
  'document-policy',
  MATCHED_PATH,
  'x-nextjs-redirect',
  'x-nextjs-rewrite',
]);
/** What a browser sends of itself with a navigation it was not led to by another page. */
const NAVIGATION: Readonly<Record<string, string>> = {
  ...BROWSER_NAVIGATION,
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  'sec-fetch-user': '?1',
};

function headingOf(html: string): string | undefined {
  const opened = HEADING.exec(html);
  if (opened === null) return undefined;
  const from = opened.index + opened[0].length;
  return html.slice(from, html.indexOf('</h1>', from)).replaceAll(TEXT_SEPARATOR, '');
}

function saidOf(ask: Ask, status: number, body: string): string {
  const isRead = status === HTTP_OK ? !ask.path.includes('/_next/static/') : ask.as !== 'props';
  if (!isRead || (status !== HTTP_OK && status !== HTTP_NOT_FOUND)) return '';
  return headingOf(body) ?? body.slice(0, EXCERPT);
}

/** The headers compared, one a line; a page's name as the client's router reads it, without a slash. */
function headersOf(ask: Ask, answer: http.IncomingMessage): string {
  const { statusCode = 0 } = answer;
  // The rules of `headers()` go onto a deployment's redirects as well, which no browser reads them of.
  if (statusCode >= HTTP_REDIRECTS && statusCode < HTTP_ERRORS) return '';
  return (
    Object.entries(answer.headers)
      .filter(([name]) => name.startsWith(OWN_PREFIX) || COMPARED.has(name))
      // `next start` names a page that is not there as well, which the client's router makes nothing of.
      .filter(([name]) => name !== MATCHED_PATH || (ask.as === 'props' && statusCode === HTTP_OK))
      .map(([name, value]) => {
        const said = String(value);
        return `${name}: ${name === MATCHED_PATH ? said.replace(/(?<=.)\/$/u, '') : said}`;
      })
      .toSorted((one, other) => one.localeCompare(other))
      .join('\n')
  );
}

/** The media type alone. A script has two names, of which `next start` uses the older (RFC 9239). */
function typeOf(answer: http.IncomingMessage): string {
  const [type = ''] = (answer.headers['content-type'] ?? '').split(';', 1);
  return type.replace('application/javascript', 'text/javascript');
}

/** What the server at `origin` answers. */
async function answerOf(origin: URL, ask: Ask): Promise<Answer> {
  const request = http.request({
    host: origin.hostname,
    port: origin.port,
    path: ask.path,
    method: ask.method ?? 'GET',
    headers: {
      host: ask.host ?? origin.host,
      ...(ask.as === 'browser' && NAVIGATION),
      ...ask.headers,
    },
    signal: AbortSignal.timeout(REQUEST_MS),
  });
  request.end();
  const [answer] = (await once(request, 'response')) as [http.IncomingMessage];
  const parts: Buffer[] = [];
  for await (const part of answer) parts.push(part as Buffer);
  const { statusCode: status = 0, headers } = answer;
  return {
    status,
    location: headers.location?.replace(origin.origin, '') ?? '',
    type: status === HTTP_OK ? typeOf(answer) : '',
    says: saidOf(ask, status, Buffer.concat(parts).toString('utf8')),
    cookies: headers['set-cookie']?.join('\n') ?? '',
    headers: headersOf(ask, answer),
  };
}

/** A request in a report's words. */
function named({ path, as, host, method = 'GET', headers }: Ask): string {
  const at = host === undefined ? '' : ` at ${host}`;
  const beside = as === 'props' || headers === undefined ? '' : ` with ${JSON.stringify(headers)}`;
  return `${method} ${path}${at} as ${as}${beside}`;
}

/**
 * Whether a request was for the props of a page that has none. `next start` renders that page and
 * sends it whole, which its client waits for and never reads; a deployment says that it has none.
 */
function isWithoutProps(ask: Ask, expected: Answer): boolean {
  return ask.as === 'props' && expected.type === HTML;
}

const PARTS = ['status', 'location', 'type', 'says', 'cookies', 'headers'] as const;

/** A server under test, by its name in a report. */
export interface Tested {
  readonly name: string;
  readonly origin: URL;
}

/** Where what `tested` answers is not what `next start` does: a line for each server's answer. */
export async function differencesOf(
  ask: Ask,
  next: URL,
  tested: readonly Tested[],
): Promise<string[]> {
  const [expected, ...answers] = await Promise.all(
    [next, ...tested.map(({ origin }) => origin)].map((origin) => answerOf(origin, ask)),
  );
  if (expected === undefined) return [];
  const read = isWithoutProps(ask, expected)
    ? PARTS.filter((part) => part !== 'type' && part !== 'says')
    : PARTS;
  return answers.flatMap((answer, at) => {
    const parts = read
      .filter((part) => answer[part] !== expected[part])
      .map((part) => `${part} ${JSON.stringify([answer[part], expected[part]])}`);
    const by = tested[at]?.name ?? '';
    return parts.length === 0
      ? []
      : [`${named(ask)}: [${by}, next start] answered ${parts.join('; ')}`];
  });
}
