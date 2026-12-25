import { cacheLife, cacheTag } from "next/cache";

const products = [
  { slug: "coffee", name: "House Blend Coffee", price: 14 },
  { slug: "tea", name: "First Flush Tea", price: 18 },
];

export async function getProducts() {
  "use cache";
  cacheLife("hours");
  cacheTag("products");
  return products;
}

export async function getProduct(slug: string) {
  "use cache";
  cacheLife("hours");
  cacheTag("products");
  return { product: products.find((item) => item.slug === slug), cachedAt: new Date().toISOString() };
}
