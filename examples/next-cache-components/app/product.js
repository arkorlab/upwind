import { cacheLife, cacheTag } from 'next/cache';

/**
 * Stands in for a database read. The id is made each time the function runs, so two pages that show
 * the same id were answered from the cache, and a new id means the function ran again.
 */
export async function getProduct() {
  'use cache';
  cacheTag('product');
  cacheLife('max');
  return { name: 'Coffee', readId: crypto.randomUUID() };
}
