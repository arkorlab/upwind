import { cookies, headers } from 'next/headers';

export default async function Page({ searchParams }) {
  const seen = {
    query: await searchParams,
    fromProxy: (await headers()).get('x-from-proxy'),
    cookie: (await cookies()).get('seen')?.value ?? null,
  };
  return <h1>{JSON.stringify(seen)}</h1>;
}
