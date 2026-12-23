import { headers } from 'next/headers';
import { Suspense } from 'react';

async function Visitor() {
  const requestHeaders = await headers();
  const visitor = requestHeaders.get('x-visitor');
  if (requestHeaders.get('x-webpack-hold') === '1') {
    const url = process.env.WEBPACK_TEST_GATE_URL ?? 'https://webpack-gate.test/continue';
    const gate = await fetch(url, {
      method: 'POST',
      headers: { 'x-visitor': visitor },
      cache: 'no-store',
    });
    if (!gate.ok) throw new Error('The PPR test gate failed');
  }
  return <span>{visitor}</span>;
}

export default function Page() {
  return (
    <main>
      <h1>Webpack shell</h1>
      <Suspense fallback={<p>Waiting for visitor</p>}>
        <Visitor />
      </Suspense>
    </main>
  );
}
