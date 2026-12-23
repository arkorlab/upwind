/** @type {import('next').NextConfig} */
const nextConfig = {
  cacheComponents: true,
  experimental: {
    // Not part of OpenNext's documented setup. Next.js 16.5.3 inflates the resume data cache of a
    // partially prerendered page with `maxOutputLength` = 5 x this limit (default 100 MB -> 500 MiB),
    // and workerd's node:zlib rejects anything above 128 MiB with a RangeError. Next.js then falls
    // back to a data-only resume and the dynamic HTML never reaches the document. 25 MB keeps the
    // limit inside what workerd accepts (5 x 25 MiB = 125 MiB); the fixture's state is about 2.5 kB.
    maxPostponedStateSize: '25mb',
  },
};

export default nextConfig;
