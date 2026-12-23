/** Next.js 16.5.0: fixed whole-factory DATA from two clean offline public server-minification-off builds. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_UNMINIFIED_IDS_16_5_0 = {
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
  crypto: 4799,
};

export const HANDLER_UNMINIFIED_FACTORIES_16_5_0: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: '381d23893a1ae7ffa5c34822666b61fae9c584be32ed3d48ac511b99e28fcb9a',
    factory: {
      ids: [
        HANDLER_UNMINIFIED_IDS_16_5_0.routeKind,
        HANDLER_UNMINIFIED_IDS_16_5_0.hoist,
        HANDLER_UNMINIFIED_IDS_16_5_0.handler,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_0.telemetryExternal,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_0.telemetry,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_0.stream,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_0.escape,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_0.path,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_0.fresh,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_0.noFallback,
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
        id: HANDLER_UNMINIFIED_IDS_16_5_0.crypto,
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
    originalSha256: '381d23893a1ae7ffa5c34822666b61fae9c584be32ed3d48ac511b99e28fcb9a',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_0.noFallback],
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
    originalSha256: '381d23893a1ae7ffa5c34822666b61fae9c584be32ed3d48ac511b99e28fcb9a',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_0.fresh],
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
    originalSha256: '64eaec8054bb1d745c223df7446440e0bcd3e8c6481523caf134ef43471dd3ba',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_0.path],
      start: 120_053,
      end: 120_190,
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
    originalSha256: '381d23893a1ae7ffa5c34822666b61fae9c584be32ed3d48ac511b99e28fcb9a',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_0.stream],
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
    originalSha256: '381d23893a1ae7ffa5c34822666b61fae9c584be32ed3d48ac511b99e28fcb9a',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_0.escape],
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
    originalSha256: '64eaec8054bb1d745c223df7446440e0bcd3e8c6481523caf134ef43471dd3ba',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_0.telemetry],
      start: 120_198,
      end: 175_072,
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
    originalSha256: '64eaec8054bb1d745c223df7446440e0bcd3e8c6481523caf134ef43471dd3ba',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_0.telemetryExternal],
      start: 119_589,
      end: 119_792,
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
    originalSha256: '381d23893a1ae7ffa5c34822666b61fae9c584be32ed3d48ac511b99e28fcb9a',
    factory: {
      ids: [HANDLER_UNMINIFIED_IDS_16_5_0.crypto],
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
