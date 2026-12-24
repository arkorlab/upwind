import { connection } from 'next/server';
import { Suspense } from 'react';

import { getRuntimeEntry, getShellEntry } from './cached';
import { Counter } from './components/counter';
import { EDIT_TOKEN } from './edit-token';

// How long each dynamic part waits before it renders. The verifier knows these numbers: the shell
// has to arrive well before the fast part, and the fast part well before the slow one.
const FAST_DELAY_MS = 400;
const SLOW_DELAY_MS = 1600;

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function ShellEntry() {
  const entry = await getShellEntry();
  return (
    <p>
      Shell cache entry{' '}
      <code data-bench="cached-shell" data-id={entry.id}>
        {entry.createdAt}
      </code>
    </p>
  );
}

async function Dynamic({ delay, name }) {
  // Nothing below this line can be prerendered: it waits for a request.
  await connection();
  await sleep(delay);
  return (
    <p>
      Dynamic {name}{' '}
      <code data-bench={`dynamic-${name}`} data-id={crypto.randomUUID()}>
        {new Date().toISOString()}
      </code>
    </p>
  );
}

async function RuntimeEntry() {
  await connection();
  const entry = await getRuntimeEntry();
  return (
    <p>
      Runtime cache entry{' '}
      <code data-bench="cached-runtime" data-id={entry.id}>
        {entry.createdAt}
      </code>
    </p>
  );
}

export default function CacheComponentsPage() {
  return (
    <main>
      <h1 data-bench="shell-title">Cache Components</h1>
      <p>
        Edit token <code data-bench="edit-token">{EDIT_TOKEN}</code>
      </p>
      <ShellEntry />
      <Counter />
      <Suspense fallback={<p data-bench="fallback-runtime">Loading the runtime entry…</p>}>
        <RuntimeEntry />
      </Suspense>
      <Suspense fallback={<p data-bench="fallback-fast">Loading the fast part…</p>}>
        <Dynamic delay={FAST_DELAY_MS} name="fast" />
      </Suspense>
      <Suspense fallback={<p data-bench="fallback-slow">Loading the slow part…</p>}>
        <Dynamic delay={SLOW_DELAY_MS} name="slow" />
      </Suspense>
      <p data-bench="shell-end">End of the static shell.</p>
    </main>
  );
}
