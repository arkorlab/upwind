export default {
  basePath: '/site',
  async rewrites() {
    return [{ source: '/alias/:id', destination: '/api/items/:id?via=rewrite' }];
  },
};
