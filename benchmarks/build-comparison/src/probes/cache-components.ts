/**
 * Probes for the `cache-components` fixture: `"use cache"` entries, a static shell that arrives
 * first, a static shell the build made, dynamic parts streamed behind it, and revalidation by tag.
 *
 * Each answers one question. Two of them used to answer two: "Static shell arrives first" also
 * asked whether the build had made the shell, so a shell that did arrive first was reported as one
 * that did not; and "Revalidation by tag" failed as a whole where one of its two entries worked.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { findFirst, isHtml, isWholeDocument, markerOf } from '../lib/html.ts';
import {
  type HttpResult,
  NAVIGATION,
  request,
  SAME_ORIGIN_FETCH,
  transportFailure,
} from '../lib/http.ts';
import {
  type FeatureRecorder,
  type FeatureResult,
  guarded,
  type ProbeContext,
  round,
} from './feature.ts';

/** How much of a delay must be visible on the wire before the parts count as sent separately. */
const DELAY_FRACTION = 0.5;
const REPEATS = 3;
const POLL_INTERVAL_MS = 250;
const POLL_DEADLINE_MS = 20_000;
const SETTLED_REQUESTS = 2;

const SHELL_MARKS = ['shell-title', 'cached-shell', 'fallback-fast', 'fallback-slow', 'shell-end'];
const DYNAMIC_MARKS = ['cached-runtime', 'dynamic-fast', 'dynamic-slow'];

interface Delays {
  readonly fast: number;
  readonly slow: number;
}

/** The delays the page waits, read from the fixture so that this and the page cannot disagree. */
async function delaysOf(fixtureDir: string): Promise<Delays> {
  const source = await readFile(path.join(fixtureDir, 'app', 'page.jsx'), 'utf8');
  const read = (name: string): number => {
    const value = new RegExp(`const ${name} = (\\d+);`, 'u').exec(source)?.[1];
    if (value === undefined) {
      throw new Error(`app/page.jsx does not define ${name}`);
    }
    return Number(value);
  };
  return { fast: read('FAST_DELAY_MS'), slow: read('SLOW_DELAY_MS') };
}

interface Document {
  readonly response: HttpResult;
  readonly shellAtMs: number | undefined;
  readonly fastAtMs: number | undefined;
  readonly slowAtMs: number | undefined;
}

/** Reads `/` to its end, noting when each marked part of it arrived. */
async function readDocument(context: ProbeContext): Promise<Document> {
  const marks = [...SHELL_MARKS, ...DYNAMIC_MARKS];
  const response = await request(`${context.baseUrl}/`, {
    headers: NAVIGATION,
    markers: marks.map(markerOf),
  });
  const at = (name: string): number | undefined => response.markerAtMs[markerOf(name)];
  const shellTimes = SHELL_MARKS.map(at);
  return {
    response,
    shellAtMs: shellTimes.every((time) => time !== undefined)
      ? Math.max(...(shellTimes as number[]))
      : undefined,
    fastAtMs: at('dynamic-fast'),
    slowAtMs: at('dynamic-slow'),
  };
}

/** Why a response is not a page: it did not arrive whole, or a browser would not show it as one. */
function pageFailure(response: HttpResult): string | undefined {
  const type = response.headers['content-type'];
  return (
    transportFailure(response) ??
    (isHtml(type) ? undefined : `HTTP 200, but ${type ?? 'no content-type'}`)
  );
}

function checkDocument(record: FeatureRecorder, label: string, document: Document): boolean {
  const failure = pageFailure(document.response);
  const whole = isWholeDocument(document.response.text);
  return record.check(
    `${label}: GET / succeeded and the document is whole`,
    failure === undefined && whole,
    failure ??
      (whole
        ? `HTTP 200, ${document.response.body.length} bytes in ${document.response.chunkCount} chunks`
        : 'the body has no </html>'),
  );
}

/** The static shell is on the wire before the dynamic parts are ready. */
export function probeShellFirst(context: ProbeContext): Promise<FeatureResult> {
  return guarded('shell-first', 'Static shell is sent before dynamic content', async (record) => {
    const delays = await delaysOf(context.fixtureDir);
    const document = await readDocument(context);
    if (!checkDocument(record, 'document', document)) {
      return;
    }
    const { shellAtMs, fastAtMs, slowAtMs } = document;
    record.note('timingsMs', {
      headers: round(document.response.headersAtMs),
      firstByte: round(document.response.firstByteAtMs),
      shell: round(shellAtMs),
      dynamicFast: round(fastAtMs),
      dynamicSlow: round(slowAtMs),
      end: round(document.response.endAtMs),
    });
    record.note('delaysMs', delays);
    if (
      !record.check(
        'the shell, both fallbacks and both dynamic parts are in the document',
        shellAtMs !== undefined && fastAtMs !== undefined && slowAtMs !== undefined,
        `shell ${round(shellAtMs) ?? 'missing'} ms, fast part ${round(fastAtMs) ?? 'missing'} ms, slow part ${round(slowAtMs) ?? 'missing'} ms`,
      ) ||
      shellAtMs === undefined ||
      fastAtMs === undefined ||
      slowAtMs === undefined
    ) {
      return;
    }
    record.check(
      `the shell arrived at least ${delays.fast * DELAY_FRACTION} ms before the fast part`,
      fastAtMs - shellAtMs >= delays.fast * DELAY_FRACTION,
      `shell at ${round(shellAtMs)} ms, fast part at ${round(fastAtMs)} ms`,
    );
    record.check(
      `the shell arrived at least ${delays.slow * DELAY_FRACTION} ms before the slow part`,
      slowAtMs - shellAtMs >= delays.slow * DELAY_FRACTION,
      `shell at ${round(shellAtMs)} ms, slow part at ${round(slowAtMs)} ms`,
    );
  });
}

/**
 * The static shell is the build's own: the cache entry written into it was made before the server
 * started. A shell that is not is rendered for the first request, which waits for what it reads.
 */
export function probeShellPrerendered(context: ProbeContext): Promise<FeatureResult> {
  return guarded('shell-prerendered', 'Static shell is made by the build', async (record) => {
    const document = await readDocument(context);
    if (!checkDocument(record, 'document', document)) {
      return;
    }
    const entry = findFirst(document.response.text, 'cached-shell');
    const createdAtMs = Date.parse(entry?.text ?? '');
    record.note('shellEntry', entry);
    record.check(
      'the shell is the one the build prerendered (its cache entry predates the server)',
      Number.isFinite(createdAtMs) && createdAtMs < context.serverStartedAtMs,
      `shell entry created at ${entry?.text ?? 'nothing'}, server started at ${new Date(context.serverStartedAtMs).toISOString()}`,
    );
  });
}

/**
 * The dynamic parts are rendered for the request and sent as each becomes ready: the fast one is
 * not held back for the slow one, and no two requests get the same ones.
 */
export function probeStreaming(context: ProbeContext): Promise<FeatureResult> {
  return guarded('streaming', 'Dynamic content streams', async (record) => {
    const delays = await delaysOf(context.fixtureDir);
    const documents = [await readDocument(context), await readDocument(context)];
    const ids: Record<string, (string | undefined)[]> = { fast: [], slow: [] };
    for (const [index, document] of documents.entries()) {
      const label = `document ${index + 1}`;
      if (!checkDocument(record, label, document)) {
        continue;
      }
      const { fastAtMs, slowAtMs, response } = document;
      record.note(`timingsMs${index + 1}`, {
        firstByte: round(response.firstByteAtMs),
        shell: round(document.shellAtMs),
        dynamicFast: round(fastAtMs),
        dynamicSlow: round(slowAtMs),
        end: round(response.endAtMs),
        chunks: response.chunkCount,
      });
      const gap = delays.slow - delays.fast;
      record.check(
        `${label}: the fast part arrived at least ${gap * DELAY_FRACTION} ms before the slow part`,
        fastAtMs !== undefined &&
          slowAtMs !== undefined &&
          slowAtMs - fastAtMs >= gap * DELAY_FRACTION,
        `fast part at ${round(fastAtMs) ?? 'missing'} ms, slow part at ${round(slowAtMs) ?? 'missing'} ms`,
      );
      record.check(
        `${label}: the slow part really waited (at least ${delays.slow * DELAY_FRACTION} ms from the start)`,
        slowAtMs !== undefined && slowAtMs >= delays.slow * DELAY_FRACTION,
        `slow part at ${round(slowAtMs) ?? 'missing'} ms`,
      );
      for (const name of ['fast', 'slow']) {
        const part = findFirst(response.text, `dynamic-${name}`);
        ids[name]?.push(part?.id);
        const renderedAtMs = Date.parse(part?.text ?? '');
        record.check(
          `${label}: the ${name} part was rendered after the server started`,
          Number.isFinite(renderedAtMs) && renderedAtMs >= context.serverStartedAtMs,
          `rendered at ${part?.text ?? 'nothing'}`,
        );
      }
    }
    record.note('dynamicIds', ids);
    for (const name of ['fast', 'slow']) {
      const seen = ids[name] ?? [];
      record.check(
        `the ${name} part differs between requests`,
        seen.length === documents.length &&
          seen.every((id) => id !== undefined) &&
          new Set(seen).size === seen.length,
        `ids: ${JSON.stringify(seen)}`,
      );
    }
  });
}

interface Entries {
  readonly failure: string | undefined;
  readonly shell: string | undefined;
  readonly shellCreatedAt: string | undefined;
  readonly runtime: string | undefined;
  readonly runtimeCreatedAt: string | undefined;
}

const ENTRY_COMPLETE = new RegExp(
  `${markerOf('cached-shell')}[^<>]*>[^<]*</code>[\\s\\S]*${markerOf('cached-runtime')}[^<>]*>[^<]*</code>`,
  'u',
);

/** The two cache entries on `/`, read without waiting for the slow part. */
async function readEntries(context: ProbeContext): Promise<Entries> {
  const response = await request(`${context.baseUrl}/`, {
    headers: NAVIGATION,
    stopWhen: (text) => ENTRY_COMPLETE.test(text),
  });
  const shell = findFirst(response.text, 'cached-shell');
  const runtime = findFirst(response.text, 'cached-runtime');
  let failure = pageFailure(response);
  if (failure === undefined && (shell?.id === undefined || runtime?.id === undefined)) {
    failure = 'the document does not carry both cache entries';
  }
  return {
    failure,
    shell: shell?.id,
    shellCreatedAt: shell?.text,
    runtime: runtime?.id,
    runtimeCreatedAt: runtime?.text,
  };
}

/**
 * `"use cache"` holds: the entry read during prerendering and the one read at request time are
 * each made once and served to every request, while the dynamic parts beside them are not.
 */
export function probeCacheComponents(context: ProbeContext): Promise<FeatureResult> {
  return guarded('cache-components', 'Cache Components ("use cache")', async (record) => {
    const seen: Entries[] = [];
    for (let index = 0; index < REPEATS; index += 1) {
      const entries = await readEntries(context);
      record.check(
        `request ${index + 1} carries both cache entries`,
        entries.failure === undefined,
        entries.failure ?? `shell ${entries.shell}, runtime ${entries.runtime}`,
      );
      seen.push(entries);
    }
    record.note('entries', seen);
    const [first] = seen;
    record.check(
      'the shell entry is the same for every request',
      first?.shell !== undefined && seen.every((entries) => entries.shell === first.shell),
      `ids: ${JSON.stringify(seen.map((entries) => entries.shell))}`,
    );
    record.check(
      'the runtime entry is the same for every request',
      first?.runtime !== undefined && seen.every((entries) => entries.runtime === first.runtime),
      `ids: ${JSON.stringify(seen.map((entries) => entries.runtime))}`,
    );
    const runtimeCreatedAtMs = Date.parse(first?.runtimeCreatedAt ?? '');
    record.check(
      'the runtime entry was made by the running server, not by the build',
      Number.isFinite(runtimeCreatedAtMs) && runtimeCreatedAtMs >= context.serverStartedAtMs,
      `runtime entry created at ${first?.runtimeCreatedAt ?? 'nothing'}, server started at ${new Date(context.serverStartedAtMs).toISOString()}`,
    );
  });
}

async function revalidate(
  record: FeatureRecorder,
  context: ProbeContext,
  tag: string,
): Promise<boolean> {
  const response = await request(`${context.baseUrl}/api/revalidate?tag=${tag}`, {
    headers: SAME_ORIGIN_FETCH,
    method: 'POST',
  });
  const failure = transportFailure(response);
  let accepted = false;
  try {
    accepted = (JSON.parse(response.text) as { revalidated?: unknown }).revalidated === true;
  } catch {
    accepted = false;
  }
  return record.check(
    `POST /api/revalidate?tag=${tag} was accepted`,
    failure === undefined && accepted,
    failure ?? `HTTP ${response.status}: ${response.text.slice(0, 200)}`,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Asks for `/` until the named entry is no longer `previous`, and says how long that took. */
async function pollForChange(
  context: ProbeContext,
  entry: 'shell' | 'runtime',
  previous: string | undefined,
): Promise<{ entries: Entries | undefined; requests: number; elapsedMs: number }> {
  const started = Date.now();
  let requests = 0;
  while (Date.now() - started < POLL_DEADLINE_MS) {
    const entries = await readEntries(context);
    requests += 1;
    if (entries.failure === undefined && entries[entry] !== previous) {
      return { entries, requests, elapsedMs: Date.now() - started };
    }
    await sleep(POLL_INTERVAL_MS);
  }
  return { entries: undefined, requests, elapsedMs: Date.now() - started };
}

async function settles(
  record: FeatureRecorder,
  context: ProbeContext,
  expected: Entries,
  label: string,
): Promise<void> {
  const seen: Entries[] = [];
  for (let index = 0; index < SETTLED_REQUESTS; index += 1) {
    seen.push(await readEntries(context));
  }
  record.check(
    `${label}: both entries then stay as they are`,
    seen.every(
      (entries) =>
        entries.failure === undefined &&
        entries.shell === expected.shell &&
        entries.runtime === expected.runtime,
    ),
    `expected shell ${expected.shell} and runtime ${expected.runtime}; saw ${JSON.stringify(seen.map((entries) => entries.failure ?? [entries.shell, entries.runtime]))}`,
  );
}

/**
 * `revalidateTag` replaces exactly what was tagged: an unrelated tag changes nothing, and an
 * entry's own tag replaces that entry alone. Revalidation may serve the stale entry once more, so
 * the change is waited for.
 */
async function checkRevalidation(
  record: FeatureRecorder,
  context: ProbeContext,
  entry: 'shell' | 'runtime',
): Promise<void> {
  const other = entry === 'runtime' ? 'shell' : 'runtime';
  const before = await readEntries(context);
  if (
    !record.check(
      'both cache entries are readable before revalidating',
      before.failure === undefined,
      before.failure ?? `shell ${before.shell}, runtime ${before.runtime}`,
    )
  ) {
    return;
  }
  record.note('before', before);

  if (await revalidate(record, context, 'bench-unrelated')) {
    await settles(record, context, before, 'after an unrelated tag');
  }

  const revalidatedAtMs = Date.now();
  if (!(await revalidate(record, context, `bench-${entry}`))) {
    return;
  }
  const changed = await pollForChange(context, entry, before[entry]);
  record.note('change', changed);
  if (
    !record.check(
      `the ${entry} entry was replaced after its tag was revalidated`,
      changed.entries !== undefined,
      changed.entries === undefined
        ? `still ${before[entry]} after ${changed.requests} requests over ${changed.elapsedMs} ms`
        : `${before[entry]} → ${changed.entries[entry]} after ${changed.requests} requests, ${changed.elapsedMs} ms`,
    ) ||
    changed.entries === undefined
  ) {
    return;
  }
  record.check(
    `the ${other} entry was left alone by the ${entry} tag`,
    changed.entries[other] === before[other],
    `${other} entry: ${before[other]} → ${changed.entries[other]}`,
  );
  const createdAt =
    entry === 'runtime' ? changed.entries.runtimeCreatedAt : changed.entries.shellCreatedAt;
  const createdAtMs = Date.parse(createdAt ?? '');
  record.check(
    `the new ${entry} entry was made after the revalidation`,
    // A clock read on the server may trail this one by a little; a second is far more than
    // the same machine's clocks differ by.
    Number.isFinite(createdAtMs) && createdAtMs >= revalidatedAtMs - 1000,
    `created at ${createdAt ?? 'nothing'}, revalidated at ${new Date(revalidatedAtMs).toISOString()}`,
  );
  await settles(record, context, changed.entries, `after the ${entry} tag`);
}

/** The entry a request reads, which the running server made. */
export function probeRuntimeTag(context: ProbeContext): Promise<FeatureResult> {
  return guarded(
    'tag-revalidation-runtime',
    'Revalidating a tag: data read at request time',
    (record) => checkRevalidation(record, context, 'runtime'),
  );
}

/** The entry inside the static shell, which has to be rendered again with it. */
export function probeShellTag(context: ProbeContext): Promise<FeatureResult> {
  return guarded(
    'tag-revalidation-shell',
    'Revalidating a tag: data in the static shell',
    (record) => checkRevalidation(record, context, 'shell'),
  );
}
