export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ app: "admin", ok: true });
}
