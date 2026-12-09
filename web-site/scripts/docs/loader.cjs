/**
 * The bundler's way into `compile.mjs`: a webpack loader, which is what Turbopack runs too
 * (`turbopack.rules` in `next.config.ts`). It turns a page of `src/content/docs/` into a module whose
 * default export is the compiled page, so a page is imported like any other module — and edited in
 * `next dev` like one, since the bundler watches what it imports.
 *
 * CommonJS, because a loader is `require`d; the compiler and everything it uses are ES modules, which
 * is why it is imported rather than required.
 */

const { statSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const COMPILER = path.join(__dirname, 'compile.mjs');

/** @this {import('webpack').LoaderContext<{ siteUrl: string, contentDir: string, repositoryPath: string }>} */
module.exports = function docsLoader(source) {
  const callback = this.async();
  const options = this.getOptions();
  const relative = path.relative(options.contentDir, this.resourcePath).split(path.sep).join('/');
  const slug = relative.replace(/\.md$/u, '').replace(/(?:^|\/)index$/u, '');
  const markdownUrl = `${options.siteUrl}/docs/${slug === '' ? 'index' : slug}.md`;
  // A change to the compiler recompiles every page: the bundler is told the page depends on it, and
  // the import names the compiler's version, since Node.js would otherwise keep the first it loaded.
  this.addDependency(COMPILER);
  const version = statSync(COMPILER).mtimeMs;
  import(`${pathToFileURL(COMPILER).href}?v=${version}`)
    .then(({ compileDocsPage }) =>
      compileDocsPage(source, {
        file: `${options.repositoryPath}/${relative}`,
        siteUrl: options.siteUrl,
        markdownUrl,
      }),
    )
    .then((page) => {
      const module = {
        slug,
        source: `${options.repositoryPath}/${relative}`,
        frontmatter: page.frontmatter,
        toc: page.toc,
        sections: page.sections,
        markdown: page.markdown,
        tree: page.tree,
      };
      callback(null, `export default ${JSON.stringify(module)};\n`);
    })
    .catch((error) => {
      callback(error);
    });
};
