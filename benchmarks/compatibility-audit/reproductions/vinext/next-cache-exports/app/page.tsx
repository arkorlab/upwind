// Both were added to next/cache in Next.js 16.4.0.
import { navigation, prefetch } from 'next/cache';
import { Suspense } from 'react';

async function Prefetched() {
  await prefetch();
  return <p>after prefetch()</p>;
}

async function Navigated() {
  await navigation();
  return <p>after navigation()</p>;
}

export default function Page() {
  return (
    <Suspense fallback={<p>loading</p>}>
      <Prefetched />
      <Navigated />
    </Suspense>
  );
}
