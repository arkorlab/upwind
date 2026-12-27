export const generateStaticParams = () => [{ slug: 'known' }];

// Nothing of the request but its path, and nothing to show before it is known: Next.js prerenders
// the page of a new path on its first visit.
export default async function Page({ params }) {
  return <p>slug {(await params).slug}</p>;
}
