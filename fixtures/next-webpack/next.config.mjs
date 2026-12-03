/** @type {import('next').NextConfig} */
export default {
  cacheComponents: true,
  webpack(config, { nextRuntime }) {
    if (nextRuntime === 'nodejs') config.output.chunkFilename = 'lazy/[name].js';
    return config;
  },
};
