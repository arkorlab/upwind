import type { Program } from '@oxc-project/types';
import { type ParserOptions, parseSync, rawTransferSupported } from 'oxc-parser';
import { parseAst } from 'rolldown/parseAst';

/** The name `parseAst` gives a source it is handed without one. */
const FILE = 'file.js';

/**
 * `parseAst`'s options, and raw transfer, which `parseSync` reads (`src-js/index.js`) though its
 * declarations leave it out.
 */
const OPTIONS: ParserOptions & { readonly experimentalRawTransfer: true } = {
  experimentalRawTransfer: true,
  lang: 'js',
  preserveParens: false,
};

/**
 * A whole output chunk's syntax tree, as `parseAst` answers it.
 *
 * `parseAst` hands its tree back as one JSON string, and a JavaScript string has a length V8 will not
 * make one past: an application's chunk of some 30 million characters has a tree longer than that,
 * and `parseAst` throws `Failed to convert rust String into napi string` instead. Where it throws,
 * oxc-parser's raw transfer is asked, which hands the same tree over in a buffer. With the options
 * `parseAst` sets (`lang: 'js'`, no `ParenthesizedExpression`), it answers that tree node for node,
 * and the analyses that walk it see no difference.
 *
 * Try raw transfer only on failure. It reserves a large buffer and keeps it for reuse, which a
 * chunk `parseAst` reads has no need of. If raw transfer is unavailable, reports a syntax error
 * or throws, the build reports `parseAst`'s original error.
 */
export function parseChunk(code: string): Program {
  try {
    return parseAst(code);
  } catch (error) {
    const tree = rawTransferTree(code);
    if (tree === undefined) throw error;
    return tree;
  }
}

/**
 * The syntax tree of a module, as it is before it is bundled. One in CommonJS may return at its top
 * level, which nothing else may, so it is read as that where it cannot be read otherwise.
 */
export function parseModule(code: string): Program {
  try {
    return parseChunk(code);
  } catch {
    return parseAst(code, { lang: 'js', sourceType: 'commonjs' });
  }
}

/** The chunk's tree through raw transfer, or `undefined` where raw transfer cannot read it. */
function rawTransferTree(code: string): Program | undefined {
  if (!rawTransferSupported()) return undefined;
  try {
    const { program, errors } = parseSync(FILE, code, OPTIONS);
    return errors.length > 0 ? undefined : program;
  } catch {
    return undefined;
  }
}
