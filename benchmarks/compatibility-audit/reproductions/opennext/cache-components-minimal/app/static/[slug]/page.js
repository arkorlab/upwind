import { Suspense } from 'react';

export const generateStaticParams = () => [{ slug: 'known' }];

async function Slug({ params }) {
  return <p>slug {(await params).slug}</p>;
}

// Nothing of the request but its path: Next.js prerenders a new path on its first visit.
export default function Page({ params }) {
  return (
    <Suspense fallback={<p>loading slug</p>}>
      <Slug params={params} />
    </Suspense>
  );
}
