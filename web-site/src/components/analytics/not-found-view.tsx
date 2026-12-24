'use client';

import { useEffect } from 'react';

import { track } from '@/lib/analytics/client.ts';

/**
 * `site:not_found_view`: a 404's pageview looks like any other, and this is what tells the two
 * apart — and the pageview's referrer says where the broken link is. The path asked for is not sent.
 * Renders nothing.
 */
export function NotFoundView(): null {
  useEffect(() => {
    track('site:not_found_view', {});
  }, []);
  return null;
}
