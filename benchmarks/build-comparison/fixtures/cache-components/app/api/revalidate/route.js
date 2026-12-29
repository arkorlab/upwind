import { revalidateTag } from 'next/cache';

import { RUNTIME_TAG, SHELL_TAG } from '../../cached';

// Tags a caller may revalidate. `bench-unrelated` tags nothing: the verifier revalidates it first
// and requires both entries to survive.
const KNOWN_TAGS = new Set([SHELL_TAG, RUNTIME_TAG, 'bench-unrelated']);

export async function POST(request) {
  const { searchParams } = new URL(request.url);
  const tag = searchParams.get('tag');
  if (tag === null || !KNOWN_TAGS.has(tag)) {
    return Response.json({ error: 'unknown tag', revalidated: false }, { status: 400 });
  }
  // 'max' marks the entries stale, and one may be served again while a new one is made. An expiry of
  // zero is the documented way for a Route Handler to have the next request wait for a new one.
  revalidateTag(tag, searchParams.get('expire') === 'now' ? { expire: 0 } : 'max');
  return Response.json({ revalidated: true, tag });
}
