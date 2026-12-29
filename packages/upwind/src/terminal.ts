import { styleText } from 'node:util';

import { ciOf } from '@stayingupwind/telemetry';

import { styleFor, wrap } from './help/render.ts';
import { jsonOutput } from './output.ts';

const LABEL_WIDTH = 8;

export interface Terminal {
  readonly interactive: boolean;
  readonly width: number;
  readonly mark: string;
  bold(text: string): string;
  dim(text: string): string;
  cyan(text: string): string;
  heading(text: string): string;
  indent(line: string): string;
  row(label: string, value: string, link?: boolean): string;
}

/** Use the same emphasis as --help. Piped logs keep stable, line-oriented output. */
export function terminal(
  stream: { readonly isTTY?: boolean; readonly columns?: number } = process.stdout,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Terminal {
  const interactive =
    !jsonOutput() &&
    stream.isTTY === true &&
    env['TERM'] !== 'dumb' &&
    !ciOf(env as NodeJS.ProcessEnv).isCi;
  const { color, width } = styleFor(stream, env);
  const locale = [env['LC_ALL'], env['LC_CTYPE'], env['LANG']].find(Boolean) ?? '';
  const unicode =
    !/^(?:C|POSIX)$/iu.test(locale) && (!locale.includes('.') || /\.utf-?8(?:@|$)/iu.test(locale));
  const mark = interactive && unicode ? '🐬 ' : '';
  const paint = (format: 'bold' | 'dim' | 'cyan', text: string): string =>
    interactive && color ? styleText(format, text, { validateStream: false }) : text;
  return {
    interactive,
    width,
    mark,
    bold: (text: string) => paint('bold', text),
    dim: (text: string) => paint('dim', text),
    cyan: (text: string) => paint('cyan', text),
    heading: (text: string) => `  ${mark}${paint('bold', text)}`,
    /** Wrap prose before adding emphasis. Leave copyable commands and URLs intact. */
    indent: (line: string) => `  ${interactive ? wrap(line, width - 2).join('\n  ') : line}`,
    row(label: string, value: string, link = false) {
      const start = `  ${label.padEnd(LABEL_WIDTH)}`;
      const text = link ? paint('cyan', value) : value;
      const prefix = start.length + value.length > width ? `  ${label}\n  ` : start;
      return `${prefix}${text}`;
    },
  };
}
