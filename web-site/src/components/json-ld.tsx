import type { ReactNode } from 'react';

import type { JsonLdDocument } from '@/lib/structured-data.ts';

/**
 * A page's structured data. `<` is written as an escape, so that no title or description can close
 * the element from inside it.
 */
export function JsonLd({ data }: { readonly data: JsonLdDocument }): ReactNode {
  const json = JSON.stringify(data).replaceAll('<', String.raw`\u003c`);
  // eslint-disable-next-line react/no-danger -- JSON of this site's own, with `<` escaped above.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}
