import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const config = {
  adapterPath:
    process.env.NEXT_ADAPTER_PATH ||
    fileURLToPath(new URL('../../packages/adapter/dist/index.js', import.meta.url)),
  turbopack: { root: import.meta.dirname },
};

export default config;
