/** @type {import('next').NextConfig} */
const config = {
  experimental: { goRoutes: true },
  turbopack: { root: import.meta.dirname },
};

export default config;
