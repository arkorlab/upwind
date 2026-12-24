import { connection } from 'next/server';
import { Suspense } from 'react';

import { getProduct, getStock } from './product.js';

/** Waits for a request, so nothing here is prerendered. The stock is read from the runtime cache. */
async function RequestTime() {
  await connection();
  const stock = await getStock();
  return (
    <>
      <p>
        {stock.count} in stock, read from the data source: <code id="stock">{stock.readId}</code>
      </p>
      <p>
        Rendered for this request: <code id="request">{crypto.randomUUID()}</code>
      </p>
    </>
  );
}

export default async function Page() {
  const product = await getProduct();
  return (
    <main>
      <h1>{product.name}</h1>
      <p>
        Read from the data source: <code id="product">{product.readId}</code>
      </p>
      <Suspense fallback={<p>Loading…</p>}>
        <RequestTime />
      </Suspense>
    </main>
  );
}
