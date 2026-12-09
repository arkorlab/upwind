export default {
  basePath: '/site',
  ...(process.env['UPWIND_GO_ORACLE'] === '1' && { distDir: '.next-oracle' }),
  experimental: { goRoutes: true },
  async rewrites() {
    return [{ source: '/alias/:id', destination: '/api/items/:id?via=rewrite' }];
  },
};
