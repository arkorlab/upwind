/** Next.js 16.5.2: fixed whole-factory DATA from two clean offline public server-minification-off builds. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_UNMINIFIED_IDS_16_5_2 = {
  handler: 5353,
  hoist: 3020,
  routeKind: 8803,
  noFallback: 3695,
  fresh: 1861,
  path: 4747,
  stream: 1111,
  escape: 8896,
  telemetry: 9963,
  telemetryExternal: 406,
  crypto: 4799,
};

export const HANDLER_UNMINIFIED_FACTORIES_16_5_2: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: '44b9dd96791155ebbe4b2493f0eedc8cc71da5c1e7864f43f7d7ff40bee05472',
    factory: {
      ids: [
        HANDLER_UNMINIFIED_IDS_16_5_2.routeKind,
        HANDLER_UNMINIFIED_IDS_16_5_2.hoist,
        HANDLER_UNMINIFIED_IDS_16_5_2.handler,
      ],
      start: 11_920,
      end: 236_133,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_2.telemetryExternal,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 25_646,
            end: 25_674,
          },
        ],
      },
      {
        ordinal: 1,
        id: HANDLER_UNMINIFIED_IDS_16_5_2.telemetry,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 25_710,
            end: 25_739,
          },
        ],
      },
      {
        ordinal: 2,
        id: HANDLER_UNMINIFIED_IDS_16_5_2.stream,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 71_614,
            end: 71_643,
          },
          {
            kind: 'require',
            start: 74_953,
            end: 74_982,
          },
          {
            kind: 'require',
            start: 75_637,
            end: 75_666,
          },
        ],
      },
      {
        ordinal: 3,
        id: HANDLER_UNMINIFIED_IDS_16_5_2.escape,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 130_616,
            end: 130_645,
          },
        ],
      },
      {
        ordinal: 4,
        id: HANDLER_UNMINIFIED_IDS_16_5_2.path,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 188_933,
            end: 188_962,
          },
          {
            kind: 'require',
            start: 195_357,
            end: 195_386,
          },
        ],
      },
      {
        ordinal: 5,
        id: HANDLER_UNMINIFIED_IDS_16_5_2.fresh,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 190_175,
            end: 190_204,
          },
        ],
      },
      {
        ordinal: 6,
        id: HANDLER_UNMINIFIED_IDS_16_5_2.noFallback,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 192_167,
            end: 192_196,
          },
        ],
      },
      {
        ordinal: 7,
        id: HANDLER_UNMINIFIED_IDS_16_5_2.crypto,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 204_234,
            end: 204_263,
          },
        ],
      },
    ],
  },
  noFallback: {
    version: 1,
    originalSha256: '44b9dd96791155ebbe4b2493f0eedc8cc71da5c1e7864f43f7d7ff40bee05472',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_2.noFallback],
      start: 236_290,
      end: 236_519,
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
    originalSha256: '44b9dd96791155ebbe4b2493f0eedc8cc71da5c1e7864f43f7d7ff40bee05472',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_2.fresh],
      start: 236_686,
      end: 240_008,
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
    originalSha256: '61b44825705919e9b242c0a611138e17343d5f37d21e6503e100087f5d386549',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_2.path],
      start: 120_056,
      end: 120_193,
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
    originalSha256: '44b9dd96791155ebbe4b2493f0eedc8cc71da5c1e7864f43f7d7ff40bee05472',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_2.stream],
      start: 236_527,
      end: 236_678,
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
    originalSha256: '44b9dd96791155ebbe4b2493f0eedc8cc71da5c1e7864f43f7d7ff40bee05472',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_2.escape],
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
    originalSha256: '61b44825705919e9b242c0a611138e17343d5f37d21e6503e100087f5d386549',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_2.telemetry],
      start: 120_201,
      end: 175_075,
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
    originalSha256: '61b44825705919e9b242c0a611138e17343d5f37d21e6503e100087f5d386549',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_2.telemetryExternal],
      start: 119_592,
      end: 119_795,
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
    originalSha256: '44b9dd96791155ebbe4b2493f0eedc8cc71da5c1e7864f43f7d7ff40bee05472',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_2.crypto],
      start: 236_141,
      end: 236_282,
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
