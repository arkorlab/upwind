/** Next.js 16.4.6: fixed whole-factory DATA from two clean offline public server-minification-off builds. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_UNMINIFIED_IDS_16_4_6 = {
  handler: 1049,
  hoist: 8159,
  routeKind: 3008,
  noFallback: 3695,
  fresh: 2249,
  path: 4747,
  stream: 1111,
  escape: 4016,
  telemetry: 6503,
  telemetryExternal: 406,
  crypto: 4799,
};

export const HANDLER_UNMINIFIED_FACTORIES_16_4_6: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: 'd4a13e2fb9ad5284622f15556a799f9ef18ff5eb7a70870759b1b7d4a6e3174e',
    factory: {
      ids: [
        HANDLER_UNMINIFIED_IDS_16_4_6.routeKind,
        HANDLER_UNMINIFIED_IDS_16_4_6.hoist,
        HANDLER_UNMINIFIED_IDS_16_4_6.handler,
      ],
      start: 15_809,
      end: 236_852,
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
        id: HANDLER_UNMINIFIED_IDS_16_4_6.telemetryExternal,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 28_792,
            end: 28_820,
          },
        ],
      },
      {
        ordinal: 1,
        id: HANDLER_UNMINIFIED_IDS_16_4_6.telemetry,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 28_856,
            end: 28_885,
          },
        ],
      },
      {
        ordinal: 2,
        id: HANDLER_UNMINIFIED_IDS_16_4_6.stream,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 76_713,
            end: 76_742,
          },
          {
            kind: 'require',
            start: 77_397,
            end: 77_426,
          },
          {
            kind: 'require',
            start: 150_991,
            end: 151_020,
          },
          {
            kind: 'require',
            start: 152_277,
            end: 152_306,
          },
        ],
      },
      {
        ordinal: 3,
        id: HANDLER_UNMINIFIED_IDS_16_4_6.escape,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 132_254,
            end: 132_283,
          },
        ],
      },
      {
        ordinal: 4,
        id: HANDLER_UNMINIFIED_IDS_16_4_6.path,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 190_744,
            end: 190_773,
          },
          {
            kind: 'require',
            start: 196_410,
            end: 196_439,
          },
        ],
      },
      {
        ordinal: 5,
        id: HANDLER_UNMINIFIED_IDS_16_4_6.fresh,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 191_986,
            end: 192_015,
          },
        ],
      },
      {
        ordinal: 6,
        id: HANDLER_UNMINIFIED_IDS_16_4_6.noFallback,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 193_978,
            end: 194_007,
          },
        ],
      },
      {
        ordinal: 7,
        id: HANDLER_UNMINIFIED_IDS_16_4_6.crypto,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 204_953,
            end: 204_982,
          },
        ],
      },
    ],
  },
  noFallback: {
    version: 1,
    originalSha256: 'd4a13e2fb9ad5284622f15556a799f9ef18ff5eb7a70870759b1b7d4a6e3174e',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_4_6.noFallback],
      start: 177,
      end: 406,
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
    originalSha256: 'd4a13e2fb9ad5284622f15556a799f9ef18ff5eb7a70870759b1b7d4a6e3174e',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_4_6.fresh],
      start: 12_463,
      end: 15_785,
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
    originalSha256: '4949b03aaedcbe91ac59cb8981453572d34e16755fcd1be36b9df01329e33e3c',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_4_6.path],
      start: 493,
      end: 630,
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
    originalSha256: 'd4a13e2fb9ad5284622f15556a799f9ef18ff5eb7a70870759b1b7d4a6e3174e',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_4_6.stream],
      start: 416,
      end: 567,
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
    originalSha256: 'd4a13e2fb9ad5284622f15556a799f9ef18ff5eb7a70870759b1b7d4a6e3174e',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_4_6.escape],
      start: 577,
      end: 12_453,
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
    originalSha256: '4949b03aaedcbe91ac59cb8981453572d34e16755fcd1be36b9df01329e33e3c',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_4_6.telemetry],
      start: 640,
      end: 55_514,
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
    originalSha256: '4949b03aaedcbe91ac59cb8981453572d34e16755fcd1be36b9df01329e33e3c',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_4_6.telemetryExternal],
      start: 25,
      end: 228,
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
    originalSha256: 'd4a13e2fb9ad5284622f15556a799f9ef18ff5eb7a70870759b1b7d4a6e3174e',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_4_6.crypto],
      start: 26,
      end: 167,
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
