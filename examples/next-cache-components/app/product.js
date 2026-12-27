import { cacheLife, cacheTag } from 'next/cache';

/**
 * Both functions stand in for a database read. The id is made each time the function runs, so two
 * pages that show the same id were answered from the cache, and a new id means it ran again.
 */
export async function getProduct() {
  'use cache';
  cacheTag('product');
  cacheLife('max');
  return { name: 'Coffee', readId: crypto.randomUUID() };
}

/** Called only while a request is being answered, so its entry is never part of the static shell. */
export async function getStock() {
  'use cache';
  cacheTag('product');
  cacheLife('max');
  return { count: 12, readId: crypto.randomUUID() };
}
