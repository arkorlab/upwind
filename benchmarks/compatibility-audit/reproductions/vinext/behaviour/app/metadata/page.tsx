import type { Metadata } from 'next';

export const metadata: Metadata = {
  openGraph: { title: 'title', determiner: 'the' },
  verification: { google: ['one', 'two'] },
};

export default function Page() {
  return <p>metadata</p>;
}
