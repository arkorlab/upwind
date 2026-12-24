import Link from "next/link";
import { getProducts } from "@/lib/products";

export default async function Home() {
  const products = await getProducts();
  return (
    <main>
      <h1>Storefront</h1>
      <ul>
        {products.map((item) => (
          <li key={item.slug}>
            <Link href={`/products/${item.slug}`}>{item.name}</Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
