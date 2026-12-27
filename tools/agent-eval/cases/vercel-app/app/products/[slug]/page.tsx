import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getProduct, getProducts } from "@/lib/products";

export async function generateStaticParams() {
  const products = await getProducts();
  return products.map(({ slug }) => ({ slug }));
}

async function Greeting() {
  const name = (await cookies()).get("customer")?.value;
  return <p>{name ? `Welcome back, ${name}` : "Welcome, guest"}</p>;
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { product, cachedAt } = await getProduct(slug);
  if (!product) notFound();
  return (
    <main>
      <h1>{product.name}</h1>
      <p>${product.price}</p>
      <p data-cached-at={cachedAt}>Prices as of {cachedAt}</p>
      <Suspense fallback={<p>Loading…</p>}>
        <Greeting />
      </Suspense>
    </main>
  );
}
