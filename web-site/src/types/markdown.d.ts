/** A documentation page, compiled by `scripts/docs/loader.cjs` (see `next.config.ts`). */
declare module '*.md' {
  const page: import('@/lib/docs/types.ts').DocsPage;
  export default page;
}
