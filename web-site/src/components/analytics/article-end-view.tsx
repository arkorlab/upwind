'use client';

import { type ReactNode, useEffect, useRef } from 'react';

import { track } from '@/lib/analytics/client.ts';

/**
 * `docs:article_end_view` when the end of a documentation page's text comes on screen, once per page
 * view: against the page's pageviews, how many readers got to the end of it. Placed after the text,
 * and before the links out of it.
 *
 * Keyed on the page: moving from one documentation page to the next keeps this instance, and the
 * next page's end is a new one to reach.
 */
export function ArticleEndView({ slug }: { readonly slug: string }): ReactNode {
  const marker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = marker.current;
    if (element === null) {
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        track('docs:article_end_view', {});
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [slug]);
  return <div ref={marker} aria-hidden="true" />;
}
