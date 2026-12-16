import { headers } from 'next/headers';
import { Suspense } from 'react';

async function Host() {
  const asked = await headers();
  return <p>{`native-departed:${asked.get('host')}`}</p>;
}

export default function Page() {
  return (
    <Suspense>
      <Host />
    </Suspense>
  );
}
