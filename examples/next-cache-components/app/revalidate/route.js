import { revalidateTag } from 'next/cache';

/** `unrelated` tags nothing: revalidating it must leave the product's entry alone. */
const TAGS = new Set(['product', 'unrelated']);

export async function POST(request) {
  const tag = new URL(request.url).searchParams.get('tag');
  if (!TAGS.has(tag)) {
    return Response.json({ error: 'unknown tag' }, { status: 400 });
  }
  revalidateTag(tag, 'max');
  return Response.json({ revalidated: tag });
}
