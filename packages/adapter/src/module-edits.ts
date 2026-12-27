import type { Node } from '@oxc-project/types';
import { RolldownMagicString } from 'rolldown';

/** What is changed in the text of a package's module, as the bundler reads it. */
export interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** `code` with `edits` made in it: of two, one inside the other, the outer. */
export function edited(code: string, edits: readonly Edit[]): RolldownMagicString {
  const source = new RolldownMagicString(code);
  let from = 0;
  const ordered = edits.toSorted((a, b) => a.start - b.start || b.end - a.end);
  for (const { start, end, text } of ordered) {
    if (start < from) continue;
    if (start === end) source.appendLeft(start, text);
    else source.overwrite(start, end, text);
    from = end;
  }
  return source;
}

/** The names in `node` that refer to nothing in the module: a member's, a property's, another module's. */
function namesOnly(node: Node): readonly (Node | null)[] {
  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- every other kind of node has none
  switch (node.type) {
    case 'MemberExpression': {
      return node.computed ? [] : [node.property];
    }
    case 'MethodDefinition':
    case 'Property':
    case 'PropertyDefinition': {
      return node.computed ? [] : [node.key];
    }
    case 'ImportSpecifier': {
      return [node.imported];
    }
    case 'ExportAllDeclaration':
    case 'ExportSpecifier': {
      return [node.exported];
    }
    case 'ExportNamedDeclaration': {
      // `export { name } from './other.js'`.
      return node.source === null ? [] : node.specifiers.map(({ local }) => local);
    }
    default: {
      return [];
    }
  }
}

/** Every reference in `tree` for which `textOf` has another text, as that text. */
export function replacedNames(
  tree: readonly Node[],
  textOf: (reference: Extract<Node, { type: 'Identifier' }>) => string | undefined,
): Edit[] {
  const names = new Set(tree.flatMap((node) => namesOnly(node)));
  // Written once, for the reference and for the name it goes by: `{ name }`, and `export { name }`.
  const properties = new Set<Node>(
    tree.flatMap((node) => (node.type === 'Property' && node.shorthand ? [node.value] : [])),
  );
  const exported = new Set<Node>(
    tree.flatMap((node) => {
      return node.type === 'ExportSpecifier' && node.local.start === node.exported.start
        ? [node.local]
        : [];
    }),
  );
  return tree.flatMap((node) => {
    if (node.type !== 'Identifier' || names.has(node)) return [];
    const text = textOf(node);
    if (text === undefined) return [];
    const { name, start, end } = node;
    if (properties.has(node)) return [{ start, end, text: `${name}:${text}` }];
    return [{ start, end, text: exported.has(node) ? `${text} as ${name}` : text }];
  });
}
