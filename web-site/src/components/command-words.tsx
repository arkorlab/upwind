import { Fragment, type ReactNode } from 'react';

/** A command as its words, so that a line of it ends between two of them and not at a hyphen. */
export function CommandWords({ command }: { readonly command: string }): ReactNode {
  return command.split(' ').map((word, index) => (
    // eslint-disable-next-line react/no-array-index-key -- the words of one fixed command
    <Fragment key={index}>
      {index > 0 && ' '}
      <span className="whitespace-nowrap">{word}</span>
    </Fragment>
  ));
}
