import { notFound } from 'next/navigation';
import { Suspense } from 'react';

async function Missing(): Promise<never> {
  await new Promise((resolve) => setTimeout(resolve, 50));
  notFound();
}

// A static page: next build renders it whole, and stores 404 as its status.
export default function Page() {
  return (
    <Suspense fallback={<p>loading</p>}>
      <Missing />
    </Suspense>
  );
}
