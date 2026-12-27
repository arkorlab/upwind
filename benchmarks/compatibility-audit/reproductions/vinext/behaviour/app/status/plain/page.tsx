import { notFound } from 'next/navigation';

export default async function Page() {
  await Promise.resolve();
  notFound();
}
