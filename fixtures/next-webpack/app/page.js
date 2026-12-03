import { headers } from 'next/headers';
import { Suspense } from 'react';

async function Visitor() {
  const requestHeaders = await headers();
  return <span>{requestHeaders.get('x-visitor')}</span>;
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
