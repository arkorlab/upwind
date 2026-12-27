export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <main id="item">{(await params).id}</main>;
}
