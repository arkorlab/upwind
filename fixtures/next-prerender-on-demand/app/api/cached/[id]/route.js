async function describe(id) {
  "use cache";
  return `cached ${id}`;
}

export function generateStaticParams() {
  return [{ id: "built" }];
}

/** Done within the prerender's first task, its body included. */
export async function GET(_request, { params }) {
  const { id } = await params;
  return new Response(await describe(id));
}
