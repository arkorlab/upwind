/** How many of a list a line names: what a program reads (`--json`) has them all. */
const NAMED = 5;

/** The first of `names`, and how many more there are. */
export function listed(names: readonly string[]): string {
  const first = names.slice(0, NAMED).join(', ');
  const more = names.length - NAMED;
  return more > 0 ? `${first} and ${String(more)} more` : first;
}
