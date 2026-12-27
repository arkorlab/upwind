/**
 * Text from outside the CLI, made safe to print on a terminal: what `upwind migrate` reads of a
 * checkout it does not trust — a binding's name, a script, a line of a diff — and the headers
 * `upwind inspect` reads off an answer, could hold a terminal's control sequences. Each control
 * character, and each mark that reorders text as it is shown, is printed as its escape, `\u001b`, so
 * it is seen and does nothing.
 */

/* eslint-disable no-control-regex -- the control characters are what this finds. */
const UNPRINTABLE =
  /[\u{0}-\u{8}\u{B}-\u{1F}\u{7F}-\u{9F}\u{61C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
/* eslint-enable no-control-regex */
const HEX = 16;
const DIGITS = 4;

/** The text with each control character, and each mark that reorders text, written as its escape. */
export function printable(text: string): string {
  return text.replaceAll(
    UNPRINTABLE,
    (character) =>
      String.raw`\u` + (character.codePointAt(0) ?? 0).toString(HEX).padStart(DIGITS, '0'),
  );
}
