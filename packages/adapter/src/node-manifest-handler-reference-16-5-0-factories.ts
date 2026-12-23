/** Next.js 16.5.0: fixed reference DATA from the marker-free, independently compiled public Pages fixture. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_REFERENCE_IDS_16_5_0 = {
  handler: 6243,
  hoist: 6554,
  routeKind: 6430,
  noFallback: 3695,
  fresh: 6431,
  path: 4747,
  stream: 1111,
  escape: 7416,
  telemetry: 2418,
  telemetryExternal: 406,
};

export const HANDLER_REFERENCE_FACTORIES_16_5_0: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: '183c308e68a463dae1f737c5fcc89b7c538125bce1699a9447d71b616730addf',
    factory: {
      ids: [
        HANDLER_REFERENCE_IDS_16_5_0.routeKind,
        HANDLER_REFERENCE_IDS_16_5_0.hoist,
        HANDLER_REFERENCE_IDS_16_5_0.handler,
      ],
      start: 4963,
      end: 40_097,
    },
    strictContext: {
      effective: true,
      scopes: [
        {
          type: 'Program',
          directives: [],
        },
        {
          type: 'ArrowFunctionExpression',
          directives: [
            {
              raw: '"use strict"',
              value: 'use strict',
            },
          ],
        },
      ],
    },
    ports: [
      {
        ordinal: 0,
        id: HANDLER_REFERENCE_IDS_16_5_0.telemetryExternal,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 10_359,
            end: 10_367,
          },
        ],
      },
      {
        ordinal: 1,
        id: HANDLER_REFERENCE_IDS_16_5_0.telemetry,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 10_379,
            end: 10_388,
          },
        ],
      },
      {
        ordinal: 2,
        id: HANDLER_REFERENCE_IDS_16_5_0.stream,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 20_913,
            end: 20_922,
          },
        ],
      },
      {
        ordinal: 3,
        id: HANDLER_REFERENCE_IDS_16_5_0.escape,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 21_830,
            end: 21_839,
          },
        ],
      },
      {
        ordinal: 4,
        id: HANDLER_REFERENCE_IDS_16_5_0.path,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 28_392,
            end: 28_401,
          },
        ],
      },
      {
        ordinal: 5,
        id: HANDLER_REFERENCE_IDS_16_5_0.fresh,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 28_405,
            end: 28_414,
          },
        ],
      },
      {
        ordinal: 6,
        id: HANDLER_REFERENCE_IDS_16_5_0.noFallback,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 28_418,
            end: 28_427,
          },
        ],
      },
    ],
  },
  noFallback: {
    version: 1,
    originalSha256: '183c308e68a463dae1f737c5fcc89b7c538125bce1699a9447d71b616730addf',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_0.noFallback],
      start: 40_165,
      end: 40_309,
    },
    strictContext: {
      effective: false,
      scopes: [
        {
          type: 'Program',
          directives: [],
        },
        {
          type: 'ArrowFunctionExpression',
          directives: [],
        },
      ],
    },
    ports: [],
  },
  fresh: {
    version: 1,
    originalSha256: '183c308e68a463dae1f737c5fcc89b7c538125bce1699a9447d71b616730addf',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_0.fresh],
      start: 40_387,
      end: 41_440,
    },
    strictContext: {
      effective: false,
      scopes: [
        {
          type: 'Program',
          directives: [],
        },
        {
          type: 'ArrowFunctionExpression',
          directives: [],
        },
      ],
    },
    ports: [],
  },
  path: {
    version: 1,
    originalSha256: 'b337f35e0436f04e026bda34d3621d90712362ab9790ea014dffb5e3757d735b',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_0.path],
      start: 45_286,
      end: 45_338,
    },
    strictContext: {
      effective: false,
      scopes: [
        {
          type: 'Program',
          directives: [],
        },
        {
          type: 'ArrowFunctionExpression',
          directives: [],
        },
      ],
    },
    ports: [],
  },
  stream: {
    version: 1,
    originalSha256: '183c308e68a463dae1f737c5fcc89b7c538125bce1699a9447d71b616730addf',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_0.stream],
      start: 40_315,
      end: 40_381,
    },
    strictContext: {
      effective: false,
      scopes: [
        {
          type: 'Program',
          directives: [],
        },
        {
          type: 'ArrowFunctionExpression',
          directives: [],
        },
      ],
    },
    ports: [],
  },
  escape: {
    version: 1,
    originalSha256: '183c308e68a463dae1f737c5fcc89b7c538125bce1699a9447d71b616730addf',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_0.escape],
      start: 21,
      end: 4947,
    },
    strictContext: {
      effective: true,
      scopes: [
        {
          type: 'Program',
          directives: [],
        },
        {
          type: 'ArrowFunctionExpression',
          directives: [
            {
              raw: '"use strict"',
              value: 'use strict',
            },
          ],
        },
      ],
    },
    ports: [],
  },
  telemetry: {
    version: 1,
    originalSha256: 'b337f35e0436f04e026bda34d3621d90712362ab9790ea014dffb5e3757d735b',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_0.telemetry],
      start: 45_344,
      end: 69_629,
    },
    strictContext: {
      effective: false,
      scopes: [
        {
          type: 'Program',
          directives: [],
        },
        {
          type: 'ArrowFunctionExpression',
          directives: [],
        },
      ],
    },
    ports: [],
  },
  telemetryExternal: {
    version: 1,
    originalSha256: 'b337f35e0436f04e026bda34d3621d90712362ab9790ea014dffb5e3757d735b',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_0.telemetryExternal],
      start: 44_996,
      end: 45_114,
    },
    strictContext: {
      effective: false,
      scopes: [
        {
          type: 'Program',
          directives: [],
        },
        {
          type: 'ArrowFunctionExpression',
          directives: [],
        },
      ],
    },
    ports: [],
  },
};
