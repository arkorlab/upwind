import { randomBytes } from 'node:crypto';

import type { Plugin } from 'rolldown';

/**
 * Keeps a CommonJS module that says `"use strict"` strict in a bundle that is CommonJS too.
 *
 * Rolldown drops the directives of the modules it bundles, and its `output.strict` is one answer
 * for all of them: `'auto'` ran every one as sloppy code, and `true` would make the ones that say
 * nothing strict, where a package that relies on sloppy code throws. So an assignment `next start`
 * refuses went through in silence in the Function, one to a name nobody declared made a global that
 * every later request of the instance read, a function called on nothing was handed the global
 * object as its `this`, and `arguments` changed with the parameters. That was all of Next.js, each
 * package left out of the server's chunks, and under Webpack the application's own code, whose
 * chunks open with the directive when every module in one is strict.
 *
 * What Rolldown does keep is a call, and it writes a module's first statement first in the function
 * it wraps the module in. So a call stands in for the directive until the bundle is rendered, and is
 * the directive again before the minifier, which keeps it, reads the function. The two are as long
 * as each other, so that no position moves and the source maps stay as they are.
 *
 * An ES module is strict without saying so, and still runs as sloppy code: Rolldown takes its
 * functions out of their module's, and one with a default among its parameters may hold no directive.
 */

const DIRECTIVE = '"use strict"';
/** What the name of the call is drawn from: its characters, less the first and the call's own. */
const DRAWN = DIRECTIVE.length - '_()'.length;

/**
 * A call of a name nothing has, of the length above. Drawn for each bundle: whatever reads so in a
 * rendered bundle becomes the directive, and the text of a fixed name would in an application's own
 * strings too.
 */
function drawStandIn(): string {
  const name = randomBytes(DRAWN).toString('base64url').replaceAll('-', '$').slice(0, DRAWN);
  return `_${name}()`;
}

/** White space and comments, and a hashbang where the file opens with one. */
const BLANK = /(?:^#!.*)?(?:\s|\/\/.*|\/\*[\s\S]*?\*\/)*/uy;
const STRING = /"(?:[^"\\\n\r]|\\[\s\S])*"|'(?:[^'\\\n\r]|\\[\s\S])*'/uy;
/** What makes a string on the line above it the start of a longer expression. */
const CONTINUES = /[%&(*,./<=>?[^`|]|!=|\+(?!\+)|-(?!-)|in(?:stanceof)?(?![\w$])/uy;

function matchAt(pattern: RegExp, code: string, at: number): string {
  pattern.lastIndex = at;
  return pattern.exec(code)?.[0] ?? '';
}

/**
 * Where the `"use strict"` a script opens with is, if it does: among the strings that are its first
 * statements, each ended by a semicolon or by the end of its line.
 */
export function strictDirective(code: string): number | undefined {
  let at = matchAt(BLANK, code, 0).length;
  for (;;) {
    const string = matchAt(STRING, code, at);
    const blank = matchAt(BLANK, code, at + string.length);
    const next = at + string.length + blank.length;
    const ended =
      code[next] === ';' ||
      next === code.length ||
      (/[\n\r]/u.test(blank) && matchAt(CONTINUES, code, next) === '');
    if (string === '' || !ended) return undefined;
    if (string.slice(1, -1) === 'use strict') return at;
    at = next;
    while (code[at] === ';') {
      at += 1;
      at += matchAt(BLANK, code, at).length;
    }
  }
}

/** Last among a bundle's plugins: a module's text is not what it was written as from here on. */
export function strictModulesPlugin(): Plugin {
  const standIn = drawStandIn();
  return {
    name: 'arkor-strict-modules',
    transform: {
      filter: { code: /["']use strict["']/u },
      handler(code) {
        const at = strictDirective(code);
        if (at === undefined) return null;
        // `null`: nothing moved, so the map there is, is still the module's.
        return {
          code: code.slice(0, at) + standIn + code.slice(at + DIRECTIVE.length),
          map: null,
        };
      },
    },
    renderChunk(code) {
      if (!code.includes(standIn)) return null;
      return { code: code.replaceAll(standIn, () => DIRECTIVE), map: null };
    },
  };
}
