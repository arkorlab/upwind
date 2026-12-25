// One built, and any other on the first request for it.
export const generateStaticParams = () => [{ id: 'first' }];

export default async function Page({ params }) {
  const { id } = await params;
  return <h1>{`item ${id}`}</h1>;
}
