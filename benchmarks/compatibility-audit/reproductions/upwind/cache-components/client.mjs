// One HTTP exchange, timestamped, read to its end or dropped as soon as `stopWhen` is satisfied.
import http from 'node:http';
import { performance } from 'node:perf_hooks';

export const NAVIGATION = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  'sec-fetch-user': '?1',
  'upgrade-insecure-requests': '1',
  'user-agent': 'Mozilla/5.0 (compatible; compatibility-audit)',
};
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function get(
  url,
  { method = 'GET', headers = NAVIGATION, stopWhen, marks = [], timeoutMs = 60_000 } = {},
) {
  return new Promise((resolve) => {
    const started = performance.now();
    const at = {};
    let text = '';
    let response;
    let firstByteAt;
    let chunks = 0;
    const done = (how) => {
      clearTimeout(timer);
      resolve({
        how,
        status: response?.statusCode,
        headers: response?.headers ?? {},
        text,
        at,
        firstByteAt,
        chunks,
        endAt: performance.now() - started,
      });
    };
    const request = http.request(
      url,
      {
        method,
        agent: false,
        headers: { connection: 'close', 'accept-encoding': 'identity', ...headers },
      },
      (r) => {
        response = r;
        at.headers = performance.now() - started;
        r.setEncoding('utf8');
        r.on('data', (chunk) => {
          firstByteAt ??= performance.now() - started;
          chunks += 1;
          text += chunk;
          for (const mark of marks)
            if (at[mark] === undefined && text.includes(`data-bench="${mark}"`))
              at[mark] = performance.now() - started;
          if (stopWhen?.(text)) {
            done('dropped');
            request.destroy();
          }
        });
        r.on('end', () => done('complete'));
        r.on('error', (e) => done(`error: ${e.message}`));
      },
    );
    const timer = setTimeout(() => {
      done('timeout');
      request.destroy();
    }, timeoutMs);
    request.on('error', (e) => done(`error: ${e.message}`));
    request.end();
  });
}
const entry = (text, name) => {
  const m = new RegExp(`data-bench="${name}" data-id="([^"]*)"[^>]*>([^<]*)<`).exec(text);
  return m ? { id: m[1], at: m[2] } : undefined;
};
const BOTH =
  /data-bench="cached-shell"[^<>]*>[^<]*<\/code>[\s\S]*data-bench="cached-runtime"[^<>]*>[^<]*<\/code>/;

/** The two entries of `/`. `read: 'drop'` hangs up as soon as both are there, as the benchmark's probe does. */
export async function entries(base, read, path = '/') {
  const r = await get(`${base}${path}`, read === 'drop' ? { stopWhen: (t) => BOTH.test(t) } : {});
  return {
    how: r.how,
    status: r.status,
    cache:
      r.headers['x-nextjs-cache'] ??
      r.headers['x-opennext-cache'] ??
      r.headers['x-vinext-cache'] ??
      null,
    shell: entry(r.text, 'cached-shell'),
    runtime: entry(r.text, 'cached-runtime'),
    endAt: Math.round(r.endAt),
  };
}
