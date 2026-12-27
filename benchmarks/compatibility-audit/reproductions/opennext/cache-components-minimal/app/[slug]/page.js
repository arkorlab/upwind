import { headers } from 'next/headers';
import { Suspense } from 'react';

export const generateStaticParams = () => [{ slug: 'known' }];

async function Dynamic() {
  return <p>dynamic {(await headers()).get('x-name') ?? 'none'}</p>;
}

async function Slug({ params }) {
  return <p>slug {(await params).slug}</p>;
}

export default function Page({ params }) {
  return (
    <main>
      <Suspense fallback={<p>loading slug</p>}>
        <Slug params={params} />
      </Suspense>
      <Suspense fallback={<p>loading</p>}>
        <Dynamic />
      </Suspense>
    </main>
  );
}
