/** Next.js 16.4.6: fixed reference DATA from the marker-free, independently compiled public Pages fixture. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_REFERENCE_IDS_16_4_6 = {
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
};

export const HANDLER_REFERENCE_FACTORIES_16_4_6: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: '133b681e8b2e883f4309ee0716dd7f7411e4f8b8e5022d29aa7bb5cee034bf5c',
    factory: {
      ids: [
        HANDLER_REFERENCE_IDS_16_4_6.routeKind,
        HANDLER_REFERENCE_IDS_16_4_6.hoist,
        HANDLER_REFERENCE_IDS_16_4_6.handler,
      ],
      start: 6306,
      end: 40_437,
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
        id: HANDLER_REFERENCE_IDS_16_4_6.telemetryExternal,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 11_447,
            end: 11_455,
          },
        ],
      },
      {
        ordinal: 1,
        id: HANDLER_REFERENCE_IDS_16_4_6.telemetry,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 11_467,
            end: 11_476,
          },
        ],
      },
      {
        ordinal: 2,
        id: HANDLER_REFERENCE_IDS_16_4_6.escape,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 22_603,
            end: 22_612,
          },
        ],
      },
      {
        ordinal: 3,
        id: HANDLER_REFERENCE_IDS_16_4_6.stream,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 26_360,
            end: 26_369,
          },
          {
            kind: 'require',
            start: 26_618,
            end: 26_627,
          },
        ],
      },
      {
        ordinal: 4,
        id: HANDLER_REFERENCE_IDS_16_4_6.path,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 29_431,
            end: 29_440,
          },
        ],
      },
      {
        ordinal: 5,
        id: HANDLER_REFERENCE_IDS_16_4_6.fresh,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 29_444,
            end: 29_453,
          },
        ],
      },
      {
        ordinal: 6,
        id: HANDLER_REFERENCE_IDS_16_4_6.noFallback,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 30_458,
            end: 30_467,
          },
        ],
      },
    ],
  },
  noFallback: {
    version: 1,
    originalSha256: '133b681e8b2e883f4309ee0716dd7f7411e4f8b8e5022d29aa7bb5cee034bf5c',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_4_6.noFallback],
      start: 83,
      end: 227,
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
    originalSha256: '133b681e8b2e883f4309ee0716dd7f7411e4f8b8e5022d29aa7bb5cee034bf5c',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_4_6.fresh],
      start: 5237,
      end: 6290,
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
    originalSha256: '2deccee58d3dcf8387079a4d0fd342cd24edf7fb071b441e51e011ba0e8da872',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_4_6.path],
      start: 310,
      end: 362,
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
    originalSha256: '133b681e8b2e883f4309ee0716dd7f7411e4f8b8e5022d29aa7bb5cee034bf5c',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_4_6.stream],
      start: 233,
      end: 299,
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
    originalSha256: '133b681e8b2e883f4309ee0716dd7f7411e4f8b8e5022d29aa7bb5cee034bf5c',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_4_6.escape],
      start: 305,
      end: 5231,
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
    originalSha256: '2deccee58d3dcf8387079a4d0fd342cd24edf7fb071b441e51e011ba0e8da872',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_4_6.telemetry],
      start: 368,
      end: 24_653,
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
    originalSha256: '2deccee58d3dcf8387079a4d0fd342cd24edf7fb071b441e51e011ba0e8da872',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_4_6.telemetryExternal],
      start: 20,
      end: 138,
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
