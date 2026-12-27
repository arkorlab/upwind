/**
 * The bundler's way into `compile.mjs`: a webpack loader, which is what Turbopack runs too
 * (`turbopack.rules` in `next.config.ts`). It turns a page of `src/content/docs/` into a module whose
 * default export is the compiled page, so a page is imported like any other module — and edited in
 * `next dev` like one, since the bundler watches what it imports.
 *
 * CommonJS, because a loader is `require`d; the compiler and everything it uses are ES modules, which
 * is why it is imported rather than required.
 */

const { readFileSync, statSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { gzipSync } = require('node:zlib');

const COMPILER = path.join(__dirname, 'compile.mjs');

/** @this {import('webpack').LoaderContext<{ siteUrl: string, contentDir: string, repositoryPath: string }>} */
module.exports = function docsLoader(source) {
  const callback = this.async();
  const options = this.getOptions();
  const relative = path.relative(options.contentDir, this.resourcePath).split(path.sep).join('/');
  // A change to the compiler recompiles every page: the bundler is told the page depends on it, and
  // the import names the compiler's version, since Node.js would otherwise keep the first it loaded.
  this.addDependency(COMPILER);
  const version = statSync(COMPILER).mtimeMs;
  import(`${pathToFileURL(COMPILER).href}?v=${version}`)
    .then(async ({ compileDocsPage, docsFile }) => {
      const { slug, locale, original, pageUrl, markdownUrl } = docsFile(relative, options.siteUrl);
      let englishSource;
      if (locale === 'ja') {
        const englishFile = path.join(options.contentDir, original);
        this.addDependency(englishFile);
        englishSource = readFileSync(englishFile, 'utf8');
      }
      const page = await compileDocsPage(source, {
        file: `${options.repositoryPath}/${relative}`,
        siteUrl: options.siteUrl,
        pageUrl,
        markdownUrl,
        locale,
        englishSource,
      });
      const module = {
        slug,
        source: `${options.repositoryPath}/${relative}`,
        frontmatter: page.frontmatter,
        toc: page.toc,
        sections: page.sections,
        markdown: page.markdown,
        tree: page.tree,
      };
      // The server bundle carries both languages, including highlighted syntax trees and examples
      // of code rejected by the adapter's source audit. Store each page as compressed data and
      // decode it once, when its server module is imported.
      const data = gzipSync(JSON.stringify(module)).toString('base64');
      callback(
        null,
        `import { Buffer } from 'node:buffer';
import { gunzipSync } from 'node:zlib';
export default JSON.parse(gunzipSync(Buffer.from('${data}', 'base64')).toString('utf8'));
`,
      );
    })
    .catch((error) => {
      callback(error);
    });
};
