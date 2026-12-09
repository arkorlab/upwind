import type { Entrypoint, StaticFile } from '@stayingupwind/core/bundle';

import { jsLiteral } from '../codegen.ts';

/** A Rust handler can coexist with Next's built-in status HTML. The URL belongs to the handler.
 * Keep the HTML for error renders in each Function, separate from its routable files. */
export type RustStatusFiles = Readonly<Record<string, StaticFile | null>>;

export function rustStatusFilesOf(
  entries: readonly Entrypoint[],
  files: StaticFile[],
  basePath: string,
): { staticFiles: StaticFile[]; rustStatusFiles?: RustStatusFiles; fallbackFiles: StaticFile[] } {
  const statuses = new Set(
    entries
      .filter(({ sourceLanguage }) => sourceLanguage === 'rust')
      .map(({ pathname }) => pathname)
      .filter((pathname) => pathname === `${basePath}/404` || pathname === `${basePath}/500`),
  );
  if (statuses.size === 0) return { staticFiles: files, fallbackFiles: [] };
  const staticFiles = files.filter((file) => !statuses.has(file.pathname));
  const fallbackFiles = files.filter((file) => statuses.has(file.pathname));
  const rustStatusFiles: Record<string, StaticFile | null> = {};
  for (const pathname of statuses) {
    rustStatusFiles[pathname] = fallbackFiles.find((file) => file.pathname === pathname) ?? null;
  }
  return { staticFiles, rustStatusFiles, fallbackFiles };
}

/**
 * The ordinary app runtime elides the branches for both kinds of handler, and the forwarding to
 * Python Functions of a deployment that has none.
 */
export function wasmRouteDefines(input: {
  goRoutes?: boolean | undefined;
  goProxy?: boolean | undefined;
  pythonRoutes?: boolean | undefined;
  rustStatusFiles?: RustStatusFiles | undefined;
}): Record<string, string> {
  return {
    __UPWIND_GO_ROUTES__: jsLiteral(input.goRoutes === true),
    __UPWIND_GO_PROXY__: jsLiteral(input.goProxy === true),
    __UPWIND_PYTHON_ROUTES__: jsLiteral(input.pythonRoutes === true),
    __UPWIND_RUST_STATUS_FILES__:
      input.rustStatusFiles === undefined ? 'undefined' : jsLiteral(input.rustStatusFiles),
  };
}
