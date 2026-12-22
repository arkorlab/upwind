import { createAdapter } from '@stayingupwind/adapter';

// Both languages together exceed the Function size limit, but most individual documentation
// pages are smaller than the default 1 MiB threshold. Keep them prerendered and let the CLI's
// cache host read the larger bodies from bundle storage when the Function would exceed the limit.
export default createAdapter({
  cacheHostModule: process.env.UPWIND_CACHE_HOST_MODULE,
  functions: { splitRouting: true },
  unshippedPrerenderBodies: {
    minBytes: 128 * 1024,
    maxBytes: 32 * 1024 * 1024,
    when: 'over-limit',
  },
  ...(process.env.UPWIND_UNSHIPPED_OUTPUTS === 'prefetch-segments' && {
    unshippedOutputs: 'prefetch-segments',
  }),
});
