import { revalidateTag } from 'next/cache';

import { RUNTIME_TAG, SHELL_TAG } from '../../cached';

// Tags a caller may revalidate. `bench-unrelated` tags nothing: the verifier revalidates it first
// and requires both entries to survive.
const KNOWN_TAGS = new Set([SHELL_TAG, RUNTIME_TAG, 'bench-unrelated']);

export async function POST(request) {
  const tag = new URL(request.url).searchParams.get('tag');
  if (tag === null || !KNOWN_TAGS.has(tag)) {
    return Response.json({ error: 'unknown tag', revalidated: false }, { status: 400 });
  }
  revalidateTag(tag, 'max');
  return Response.json({ revalidated: true, tag });
}
