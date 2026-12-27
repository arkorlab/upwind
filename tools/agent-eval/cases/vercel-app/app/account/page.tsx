import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

async function Orders() {
  const customer = (await cookies()).get("customer")?.value;
  if (!customer) redirect("/login");
  return <p>Orders of {customer}</p>;
}

export default function AccountPage() {
  return (
    <main>
      <h1>Your account</h1>
      <Suspense fallback={<p>Loading…</p>}>
        <Orders />
      </Suspense>
    </main>
  );
}
