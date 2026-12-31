/**
 * The globals through which React loads a page's client components, under names of the edge
 * runtime's own: for `transform.define`, in each bundle of what Next.js built for that runtime.
 *
 * Next.js sets the two to the loader of the page as each render begins (`server/app-render`), and
 * React reads them through the rest of it. On Next.js's own server the edge runtime has a global
 * object of its own; here its chunks share the Node.js runtime's. With one pair for the two, a page
 * that was being rendered when a page of the other runtime began loaded its components from the
 * other's chunks, and answered `500` (`module factory is not available`, `chunk loading is not
 * supported`). Two pages of one runtime do not: its chunks register with one loader, whichever page
 * they came with.
 */
export const EDGE_LOADER_GLOBALS: Readonly<Record<string, string>> = {
  'globalThis.__next_require__': 'globalThis.__upwind_edge_require__',
  'globalThis.__next_chunk_load__': 'globalThis.__upwind_edge_chunk_load__',
};
