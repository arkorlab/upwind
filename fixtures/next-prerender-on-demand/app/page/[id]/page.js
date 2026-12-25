async function describe(id) {
  "use cache";
  return `page ${id}`;
}

export function generateStaticParams() {
  return [{ id: "built" }];
}

/** The parameter goes into a cached function: the input whose wait `hanging-input-abort` moves. */
export default async function Page({ params }) {
  const { id } = await params;
  return <p>{await describe(id)}</p>;
}
