import { connection } from 'next/server';
import { Suspense } from 'react';

import { getProduct } from './product.js';

/** Waits for a request, so nothing here is prerendered: its id is new on every page load. */
async function RequestTime() {
  await connection();
  return (
    <p>
      Rendered for this request: <code id="request">{crypto.randomUUID()}</code>
    </p>
  );
}

export default async function Page() {
  const product = await getProduct();
  return (
    <main>
      <h1>{product.name}</h1>
      <p>
        Read from the data source: <code id="cached">{product.readId}</code>
      </p>
      <Suspense fallback={<p>Loading…</p>}>
        <RequestTime />
      </Suspense>
    </main>
  );
}
