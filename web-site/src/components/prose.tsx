import { Fragment, type ReactNode } from 'react';

/**
 * A sentence from the dictionary, with its backticks set as code.
 *
 * The copy on this site is full of names a reader types — `next build`, `upwind dev`, `.arkor/` —
 * and a paragraph that spelled them in the body face would be asking the reader to guess which words
 * are literal. Markdown's own notation is what the dictionaries are written in, and this is the whole
 * of the notation: one character, split on, alternating.
 *
 * Only `content/` is ever passed here, so there is no untrusted string and nothing to sanitise: the
 * parts are text nodes either way, never markup.
 */

const INLINE_CODE = 'font-mono text-[0.92em] tracking-normal wrap-anywhere';

const NO_BREAK_SPACE = '\u00a0';

/**
 * A space before Japanese follows a Latin word, a number or code, and what comes next belongs to it: a
 * particle or a counter. A plain space let the next line begin with that: 「Node.js / にデプロイ」.
 */
const BEFORE_JAPANESE = / (?=[\p{sc=Hira}\p{sc=Kana}\p{sc=Han}])/gu;
/** Inside a phrase, the one after Japanese too. At the end of it the line may still break. */
const AFTER_JAPANESE = /(?<=[\p{sc=Hira}\p{sc=Kana}\p{sc=Han}ー]) (?!$)/gu;

export function Prose({ children }: { readonly children: string }): ReactNode {
  const parts = children.replace(BEFORE_JAPANESE, NO_BREAK_SPACE).split('`');
  if (parts.length === 1) {
    return parts[0];
  }
  return (
    <>
      {parts.map((part, index) =>
        // Odd parts sat between two backticks; even ones are the prose around them.
        index % 2 === 0 ? (
          part
        ) : (
          <code key={`${String(index)}:${part}`} className={INLINE_CODE}>
            {part}
          </code>
        ),
      )}
    </>
  );
}

/**
 * A title or a label from the dictionary, on as many lines as it takes: where it has `|`, a line may
 * end there and nowhere else. Japanese has no spaces to break at, and `word-break: auto-phrase`, which
 * finds the phrases, is Chrome's alone: without it, as on an iPhone, a title broke as 「エージェン／トに」.
 * A space where the line may end is typed before the `|`.
 */
export function Phrases({ children }: { readonly children: string }): ReactNode {
  const phrases = children.split('|');
  if (phrases.length === 1) {
    return <Prose>{children}</Prose>;
  }
  return (
    <span className="wrap-anywhere [word-break:keep-all] [&_code]:whitespace-nowrap">
      {phrases.map((phrase, index) => (
        <Fragment key={`${String(index)}:${phrase}`}>
          {index === 0 ? null : <wbr />}
          <Prose>{phrase.replace(AFTER_JAPANESE, NO_BREAK_SPACE)}</Prose>
        </Fragment>
      ))}
    </span>
  );
}
