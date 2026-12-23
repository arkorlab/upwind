/** Next.js 16.5.1: fixed whole-factory DATA from two clean offline public server-minification-off builds. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_UNMINIFIED_IDS_16_5_1 = {
  handler: 249,
  hoist: 2464,
  routeKind: 7092,
  noFallback: 3695,
  fresh: 8805,
  path: 4747,
  stream: 1111,
  escape: 641,
  telemetry: 1577,
  telemetryExternal: 406,
  crypto: 4799,
};

export const HANDLER_UNMINIFIED_FACTORIES_16_5_1: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: '11bac77022a0514d2da0024870020587b6ffda2f8d91fb7d3786444add94e195',
    factory: {
      ids: [
        HANDLER_UNMINIFIED_IDS_16_5_1.routeKind,
        HANDLER_UNMINIFIED_IDS_16_5_1.hoist,
        HANDLER_UNMINIFIED_IDS_16_5_1.handler,
      ],
      start: 11_918,
      end: 236_125,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_1.telemetryExternal,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_1.telemetry,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_1.stream,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_1.escape,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 130_613,
            end: 130_641,
          },
        ],
      },
      {
        ordinal: 4,
        id: HANDLER_UNMINIFIED_IDS_16_5_1.path,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 188_926,
            end: 188_955,
          },
          {
            kind: 'require',
            start: 195_350,
            end: 195_379,
          },
        ],
      },
      {
        ordinal: 5,
        id: HANDLER_UNMINIFIED_IDS_16_5_1.fresh,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 190_168,
            end: 190_197,
          },
        ],
      },
      {
        ordinal: 6,
        id: HANDLER_UNMINIFIED_IDS_16_5_1.noFallback,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 192_160,
            end: 192_189,
          },
        ],
      },
      {
        ordinal: 7,
        id: HANDLER_UNMINIFIED_IDS_16_5_1.crypto,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 204_227,
            end: 204_256,
          },
        ],
      },
    ],
  },
  noFallback: {
    version: 1,
    originalSha256: '11bac77022a0514d2da0024870020587b6ffda2f8d91fb7d3786444add94e195',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_1.noFallback],
      start: 236_282,
      end: 236_511,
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
    originalSha256: '11bac77022a0514d2da0024870020587b6ffda2f8d91fb7d3786444add94e195',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_1.fresh],
      start: 236_678,
      end: 240_000,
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
    originalSha256: '6c0379c329b2171edd20b2dde0b4abb942f1ed644d1cb8b008adbd3adbc0893d',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_1.path],
      start: 120_050,
      end: 120_187,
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
    originalSha256: '11bac77022a0514d2da0024870020587b6ffda2f8d91fb7d3786444add94e195',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_1.stream],
      start: 236_519,
      end: 236_670,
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
    originalSha256: '11bac77022a0514d2da0024870020587b6ffda2f8d91fb7d3786444add94e195',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_1.escape],
      start: 21,
      end: 11_897,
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
    originalSha256: '6c0379c329b2171edd20b2dde0b4abb942f1ed644d1cb8b008adbd3adbc0893d',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_1.telemetry],
      start: 120_195,
      end: 175_069,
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
    originalSha256: '6c0379c329b2171edd20b2dde0b4abb942f1ed644d1cb8b008adbd3adbc0893d',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_1.telemetryExternal],
      start: 119_586,
      end: 119_789,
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
    originalSha256: '11bac77022a0514d2da0024870020587b6ffda2f8d91fb7d3786444add94e195',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_1.crypto],
      start: 236_133,
      end: 236_274,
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
