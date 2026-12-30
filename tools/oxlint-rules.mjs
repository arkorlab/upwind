// Oxlint's no-restricted-imports also rejects namespace imports when importNames is set.
function forbid(selectors, message) {
  return {
    create(context) {
      return Object.fromEntries(
        selectors.map((selector) => [selector, (node) => context.report({ node, message })]),
      );
    },
  };
}

export default {
  meta: { name: 'upwind' },
  rules: {
    'namespace-zod': forbid(
      [
        "ImportDeclaration[source.value='zod'][importKind!='type'] > ImportSpecifier[imported.name='z'][importKind!='type']",
        "ImportDeclaration[source.value='zod'][importKind!='type'] > ImportDefaultSpecifier",
      ],
      "Import zod as `import * as z from 'zod'` so bundlers can tree-shake it.",
    ),
    'named-default-function': forbid(
      ['ExportDefaultDeclaration > ArrowFunctionExpression'],
      'Default-export a named function declaration.',
    ),
    'no-enum': forbid(['TSEnumDeclaration'], 'Use string literal unions instead of enums.'),
    'no-parameter-property': forbid(
      ['TSParameterProperty'],
      'Declare fields explicitly for erasable syntax.',
    ),
  },
};
