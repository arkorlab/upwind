import { headers } from 'next/headers';
import { Suspense } from 'react';

async function cached() {
  'use cache';
  return 'cached';
}

async function Dynamic() {
  return <p>dynamic {(await headers()).get('x-name') ?? 'none'}</p>;
}

export default async function Page() {
  return (
    <main>
      <p>{await cached()}</p>
      <Suspense fallback={<p>loading</p>}>
        <Dynamic />
      </Suspense>
    </main>
  );
}
