import type { MetadataRoute } from 'next';

import { SITE_URL } from '@/lib/site.ts';

/**
 * Everything here is meant to be read, so nothing is disallowed. The one thing worth saying is where
 * the sitemap is, absolutely — a crawler that found this file under another of the site's names,
 * `www` or the domain it had before, would otherwise be told about a sitemap there, and not at the
 * name every URL in it carries.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/' }],
    sitemap: new URL('/sitemap.xml', SITE_URL).href,
  };
}
