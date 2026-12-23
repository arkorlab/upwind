/** Next.js 16.5.3: fixed whole-factory DATA from two clean offline public server-minification-off builds. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_UNMINIFIED_IDS_16_5_3 = {
  handler: 5008,
  hoist: 492,
  routeKind: 6158,
  noFallback: 3695,
  fresh: 1835,
  path: 4747,
  stream: 1111,
  escape: 2501,
  telemetry: 8236,
  telemetryExternal: 406,
  crypto: 4799,
};

export const HANDLER_UNMINIFIED_FACTORIES_16_5_3: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: '839c727270bb0c8012d80cbd4abed6916427a9eac11cfac79f46dba8bfcfe157',
    factory: {
      ids: [
        HANDLER_UNMINIFIED_IDS_16_5_3.routeKind,
        HANDLER_UNMINIFIED_IDS_16_5_3.hoist,
        HANDLER_UNMINIFIED_IDS_16_5_3.handler,
      ],
      start: 11_919,
      end: 236_131,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_3.telemetryExternal,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 25_644,
            end: 25_672,
          },
        ],
      },
      {
        ordinal: 1,
        id: HANDLER_UNMINIFIED_IDS_16_5_3.telemetry,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 25_708,
            end: 25_737,
          },
        ],
      },
      {
        ordinal: 2,
        id: HANDLER_UNMINIFIED_IDS_16_5_3.stream,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 71_612,
            end: 71_641,
          },
          {
            kind: 'require',
            start: 74_951,
            end: 74_980,
          },
          {
            kind: 'require',
            start: 75_635,
            end: 75_664,
          },
        ],
      },
      {
        ordinal: 3,
        id: HANDLER_UNMINIFIED_IDS_16_5_3.escape,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 130_614,
            end: 130_643,
          },
        ],
      },
      {
        ordinal: 4,
        id: HANDLER_UNMINIFIED_IDS_16_5_3.path,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 188_931,
            end: 188_960,
          },
          {
            kind: 'require',
            start: 195_355,
            end: 195_384,
          },
        ],
      },
      {
        ordinal: 5,
        id: HANDLER_UNMINIFIED_IDS_16_5_3.fresh,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 190_173,
            end: 190_202,
          },
        ],
      },
      {
        ordinal: 6,
        id: HANDLER_UNMINIFIED_IDS_16_5_3.noFallback,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 192_165,
            end: 192_194,
          },
        ],
      },
      {
        ordinal: 7,
        id: HANDLER_UNMINIFIED_IDS_16_5_3.crypto,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 204_232,
            end: 204_261,
          },
        ],
      },
    ],
  },
  noFallback: {
    version: 1,
    originalSha256: '839c727270bb0c8012d80cbd4abed6916427a9eac11cfac79f46dba8bfcfe157',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_3.noFallback],
      start: 236_288,
      end: 236_517,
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
    originalSha256: '839c727270bb0c8012d80cbd4abed6916427a9eac11cfac79f46dba8bfcfe157',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_3.fresh],
      start: 236_684,
      end: 240_006,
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
    originalSha256: 'fe6c493588da3ed8a030b3550cf23a6e373c67e7f2a193fa516a41a606fc4602',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_3.path],
      start: 120_058,
      end: 120_195,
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
    originalSha256: '839c727270bb0c8012d80cbd4abed6916427a9eac11cfac79f46dba8bfcfe157',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_3.stream],
      start: 236_525,
      end: 236_676,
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
    originalSha256: '839c727270bb0c8012d80cbd4abed6916427a9eac11cfac79f46dba8bfcfe157',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_3.escape],
      start: 22,
      end: 11_898,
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
    originalSha256: 'fe6c493588da3ed8a030b3550cf23a6e373c67e7f2a193fa516a41a606fc4602',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_3.telemetry],
      start: 120_203,
      end: 175_077,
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
    originalSha256: 'fe6c493588da3ed8a030b3550cf23a6e373c67e7f2a193fa516a41a606fc4602',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_3.telemetryExternal],
      start: 119_594,
      end: 119_797,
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
  crypto: {
    version: 1,
    originalSha256: '839c727270bb0c8012d80cbd4abed6916427a9eac11cfac79f46dba8bfcfe157',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_3.crypto],
      start: 236_139,
      end: 236_280,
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
