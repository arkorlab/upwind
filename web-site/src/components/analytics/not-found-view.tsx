'use client';

import { useEffect } from 'react';

import { track } from '@/lib/analytics/client.ts';

/**
 * `site:not_found_view`, with the path that was asked for: a 404's pageview looks like any other,
 * and this is what tells the two apart — and, with the pageview's referrer, which link is broken.
 * Renders nothing.
 */
export function NotFoundView(): null {
  useEffect(() => {
    track('site:not_found_view', { requested_path: location.pathname });
  }, []);
  return null;
}
