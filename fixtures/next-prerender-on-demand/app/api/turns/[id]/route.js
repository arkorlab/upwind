const TURNS = 3;

async function describe(id) {
  "use cache";
  return `turns ${id}`;
}

export function generateStaticParams() {
  return [{ id: "built" }];
}

/** Waits on immediates, which Next.js runs within the task that scheduled them. */
export async function GET(_request, { params }) {
  const { id } = await params;
  const text = await describe(id);
  for (let turn = 0; turn < TURNS; turn += 1) {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  }
  return new Response(text);
}
