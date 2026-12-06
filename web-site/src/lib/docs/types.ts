import type { Root } from 'hast';

/**
 * A documentation page as `scripts/docs/loader.cjs` compiles it: what a `.md` under
 * `src/content/docs/` is when it is imported.
 */
export interface DocsPage {
  /** The page's path under `/docs`, without a leading slash; `''` for `/docs` itself. */
  readonly slug: string;
  /** The page's file in the repository, for "Edit this page". */
  readonly source: string;
  readonly frontmatter: DocsFrontmatter;
  readonly toc: readonly DocsTocEntry[];
  readonly sections: readonly DocsSection[];
  /** The page as plain Markdown, every directive written out, links absolute. */
  readonly markdown: string;
  readonly tree: Root;
}

export interface DocsFrontmatter {
  readonly title: string;
  readonly description: string;
  /** A shorter name for the sidebar, where the title is long. */
  readonly sidebar?: string;
  /** A feature that is not in the npm release yet, or not settled (`DocsStatus`). */
  readonly status?: string;
}

export type DocsStatus = 'next-release' | 'experimental' | 'beta';

export interface DocsTocEntry {
  readonly depth: number;
  readonly id: string;
  readonly text: string;
}

export interface DocsSection {
  readonly id: string;
  readonly heading: string;
  readonly text: string;
}
