import { type Plugin, RolldownMagicString } from 'rolldown';

/**
 * Lines of packages that cannot run on Workers as they are written, where the package itself has
 * another way, or needs none for what a server asks of it.
 *
 * Each is found by its own words, in the package's file or in a chunk Turbopack bundled it into, and
 * replaced on its own: a release that writes the line otherwise is left as it is, and fails as it did
 * before. Kept to packages an application cannot be expected to replace, each with the failure it had.
 */
interface PackageFix {
  readonly name: string;
  readonly line: RegExp;
  /** What goes in its place in `file`, whose source it is in; `undefined` where it is to stay. */
  readonly instead: (file: string, source: string) => string | undefined;
}

const FIXES: readonly PackageFix[] = [
  {
    // `mysql2` makes a parser for each query's columns out of text: `EvalError: Code generation from
    // strings disallowed for this context`, on the first query. The option it documents for Workers
    // has it read rows without, and nothing on Workers can do without the option.
    name: 'mysql2',
    // Its line alone: the option of the same name out of what it was given, made a boolean, and
    // the statement ended there. Any other use of a field of this name is somebody else's and
    // stays: read as "an assignment and whatever follows", a comparison with the field became an
    // assignment, and a value with a `;` in a string, or one inside `[…]` or `… ? … : …`, was cut
    // where it left code that does not parse.
    line: /this\.disableEval\s*=\s*Boolean\(\s*[\w$.]+(?<=\.disableEval)\s*\)(?=\s*(?:[,;})]|$))/gu,
    instead: () => 'this.disableEval=!0',
  },
  {
    // The same line as a minifier writes it.
    name: 'mysql2',
    line: /this\.disableEval\s*=\s*!!\s*[\w$.]+(?<=\.disableEval)(?=\s*(?:[,;})]|$))/gu,
    instead: () => 'this.disableEval=!0',
  },
  {
    // `http2-wrapper` takes a class of Node.js's off the inside of a TLS socket as it is loaded, for
    // proxies over HTTP/2: `Cannot read properties of undefined (reading 'constructor')`, which is all
    // an application that imports `got` answered. Without it, what is not such a proxy works.
    name: 'http2-wrapper',
    line: /\._handle\._parentWrap\.constructor/gu,
    instead: () => '._handle?._parentWrap?.constructor',
  },
  {
    // `pdfjs-dist` runs its worker in the same thread on a server, from the file beside its own, by a
    // name it keeps in a setting: `Setting up fake worker failed`. The two are one release, and no
    // other file will do, so the file beside it is what is loaded, whatever the setting says.
    name: 'pdfjs-dist',
    line: /import\(\s*(?:\/\*[^*]*\*\/\s*)*this\.workerSrc\s*\)/gu,
    instead: (file) => {
      const own = /[/\\]pdfjs-dist[/\\](?:.+[/\\])?pdf(?<min>\.min)?\.mjs$/u.exec(file);
      return own === null ? undefined : `import("./pdf.worker${own.groups?.['min'] ?? ''}.mjs")`;
    },
  },
  {
    // Version 5 of it, and `pdf-parse` 2 on it, make a matrix as they are loaded, for the patterns of
    // a page they draw: `DOMMatrix is not defined`, where the class is only a browser's or a native
    // canvas's. Reading a document's text or its data asks for none, and drawing a page stops at the
    // canvas it needs all the same. Told from an application's own line by the library's warning.
    name: 'pdfjs-dist',
    line: /(?<!\?)=\s*new DOMMatrix(?:\(\))?(?=[,;\n])/gu,
    instead: (_file, source) => {
      const isLibrary = source.includes('Cannot polyfill `DOMMatrix`');
      return isLibrary ? '=globalThis.DOMMatrix&&new DOMMatrix()' : undefined;
    },
  },
  {
    // `nodemailer` looks a server's name up itself, and from version 10 on connects to the address
    // it found, with the name beside it for the certificate. On Workers `node:dns` asks a public
    // resolver over HTTPS, which knows no name of a private network and which not every machine a
    // preview runs on can reach (`queryA ENOTFOUND <name>`, in every version), and a connection
    // that is secured from its first byte is checked against what it was made to, the address,
    // which the certificate of a public server seldom carries (`proxy request failed, cannot
    // connect to the specified address`). Workers look a name up where they connect to it, as they
    // do for every other client, so the name is taken as an address is: nodemailer's own branch for
    // a server it has nothing to look up for.
    name: 'nodemailer',
    // The test of that branch alone, told by the addresses it goes on to make of the same host
    // before anything is closed: in a block of its own as the package has it, or handed straight on
    // as Turbopack's minifier writes it (`!a.host||j.isIP(a.host))return b(null,p({addresses:[a.host],…`).
    line: /!(?<options>[\w$]+)\.host\s*\|\|\s*[\w$.]+\.isIP\(\k<options>\.host\)(?=\)[^}]*?\baddresses:\s*\[\k<options>\.host\])/gu,
    instead: () => '!0',
  },
];

/** What one of the lines has in it, asked before any is looked for. */
const WORDS =
  /this\.disableEval|\._parentWrap\.|this\.workerSrc|new DOMMatrix\b|\{\s*addresses:\s*\[/u;

/** `source`, of `file`, with what Workers cannot run of it replaced; `undefined` where it has none. */
export function withPackageFixes(source: string, file: string): RolldownMagicString | undefined {
  const rewritten = new RolldownMagicString(source);
  let found = false;
  for (const { line, instead } of FIXES) {
    for (const { 0: text, index } of source.matchAll(line)) {
      const replacement = instead(file, source);
      if (replacement === undefined) continue;
      found = true;
      rewritten.overwrite(index, index + text.length, replacement);
    }
  }
  return found ? rewritten : undefined;
}

/** Replaces the lines above in what a Function bundles. */
export function packageFixesPlugin(): Plugin {
  return {
    name: 'upwind-package-fixes',
    transform: {
      filter: { code: WORDS },
      handler(source, id) {
        const code = withPackageFixes(source, id);
        return code === undefined ? null : { code };
      },
    },
  };
}
