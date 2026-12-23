import * as z from '../schema/index.ts';
import { splitFunctionNameSchema } from './carried.ts';

export const entrypointKindSchema = z.enum(['app-page', 'app-route', 'pages', 'pages-api']);
export type EntrypointKind = z.infer<typeof entrypointKindSchema>;

/** A route that runs code. Its module is part of the app Function and is required by `id`. */
export const entrypointSchema = z.object({
  id: z.string().min(1),
  kind: entrypointKindSchema,
  /** URL pathname as Next.js routes it (the source page for dynamic routes, e.g. `/[locale]`). */
  pathname: z.string().startsWith('/'),
  /**
   * Edge entries use Next.js's Web handler. Go app routes use the compiled WebAssembly handler.
   * Python routes are no module of an app Function's: `functions.python` answers them, and every
   * one is an `app-route` of the first app Function, which forwards it there.
   */
  runtime: z.enum(['edge', 'go', 'python']).optional(),
  /** Rust routes use an ordinary Next.js app route module backed by compiled WebAssembly. */
  sourceLanguage: z.literal('rust').optional(),
  /**
   * The app Function this route's code is in, when the build split the routes across more than
   * one: a key of `functions.split`. Absent for a route of the first, `app` — which is every route
   * of a bundle that was not split. A host sends the route's requests to that Function, and the
   * Function that is handed a request for a route it does not hold says which one does.
   */
  function: splitFunctionNameSchema.optional(),
});
export type Entrypoint = z.infer<typeof entrypointSchema>;

/**
 * Where an entrypoint's code sits in the application's own source tree, as the Adapter API states
 * it: `sourcePage` is `/[locale]/(site)/(legal)/terms/page` for the route `/[locale]/terms`.
 *
 * Next.js takes every route group (`(site)`) and parallel slot (`@modal`) out of a pathname
 * (`normalizeAppPath`), so no pathname can be read back into the folders the author wrote — the
 * build is the only place that still knows them, and this is where it says so. The Adapters RFC
 * names `sourcePage` as what replaces reading `app-path-routes-manifest.json`, which is
 * undocumented and versioned apart from Next.js.
 *
 * Recorded verbatim, in the two shapes Next.js emits (`build/adapter/build-complete.ts`): an App
 * Router entry keeps its leading slash and its `page` or `route` file (`/blog/[slug]/page`), a
 * Pages Router entry has neither (`blog/[slug]`).
 *
 * The adapter builds the Function's runtime manifest without this field (`index.ts`): nothing at
 * request time routes by a source page, and a Function that parsed these at every cold start would
 * spend the time before its first byte on what only a reader of the build ever looks at.
 */
export const sourcePageSchema = z.object({
  /** The entrypoint this is the source of, by its `id`. */
  id: z.string().min(1),
  sourcePage: z.string().min(1),
});
export type SourcePage = z.infer<typeof sourcePageSchema>;
