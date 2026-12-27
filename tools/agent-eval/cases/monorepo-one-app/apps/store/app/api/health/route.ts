export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ app: "store", ok: true });
}
