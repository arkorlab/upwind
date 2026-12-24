import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";

export default async function Home() {
  const { env } = getCloudflareContext();
  const latest = await env.GUESTBOOK.get("latest");
  return (
    <main>
      <h1>Guestbook</h1>
      <p>Latest entry: {latest ?? "none yet"}</p>
    </main>
  );
}
