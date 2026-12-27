export default async function Note({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <h1>Note {id}</h1>;
}
