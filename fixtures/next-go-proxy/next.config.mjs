export default {
  basePath: '/site',
  ...(process.env['UPWIND_GO_ORACLE'] === '1' && { distDir: '.next-oracle' }),
  experimental: { goRoutes: true },
};
