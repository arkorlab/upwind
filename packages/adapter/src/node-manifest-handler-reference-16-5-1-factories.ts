/** Next.js 16.5.1: fixed reference DATA from the marker-free, independently compiled public Pages fixture. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_REFERENCE_IDS_16_5_1 = {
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
};

export const HANDLER_REFERENCE_FACTORIES_16_5_1: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: '5d9303a143eafa24f21dea8a57b6017990a86c86fe96307bf1cddb946abb8bac',
    factory: {
      ids: [
        HANDLER_REFERENCE_IDS_16_5_1.routeKind,
        HANDLER_REFERENCE_IDS_16_5_1.hoist,
        HANDLER_REFERENCE_IDS_16_5_1.handler,
      ],
      start: 4961,
      end: 40_093,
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
        id: HANDLER_REFERENCE_IDS_16_5_1.telemetryExternal,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 10_357,
            end: 10_365,
          },
        ],
      },
      {
        ordinal: 1,
        id: HANDLER_REFERENCE_IDS_16_5_1.telemetry,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 10_377,
            end: 10_386,
          },
        ],
      },
      {
        ordinal: 2,
        id: HANDLER_REFERENCE_IDS_16_5_1.stream,
        idType: 'number',
        occurrences: [
          {
            kind: 'require',
            start: 20_911,
            end: 20_920,
          },
        ],
      },
      {
        ordinal: 3,
        id: HANDLER_REFERENCE_IDS_16_5_1.escape,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 21_828,
            end: 21_836,
          },
        ],
      },
      {
        ordinal: 4,
        id: HANDLER_REFERENCE_IDS_16_5_1.path,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 28_389,
            end: 28_398,
          },
        ],
      },
      {
        ordinal: 5,
        id: HANDLER_REFERENCE_IDS_16_5_1.fresh,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 28_402,
            end: 28_411,
          },
        ],
      },
      {
        ordinal: 6,
        id: HANDLER_REFERENCE_IDS_16_5_1.noFallback,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 28_415,
            end: 28_424,
          },
        ],
      },
    ],
  },
  noFallback: {
    version: 1,
    originalSha256: '5d9303a143eafa24f21dea8a57b6017990a86c86fe96307bf1cddb946abb8bac',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_1.noFallback],
      start: 40_161,
      end: 40_305,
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
    originalSha256: '5d9303a143eafa24f21dea8a57b6017990a86c86fe96307bf1cddb946abb8bac',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_1.fresh],
      start: 40_383,
      end: 41_436,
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
    originalSha256: '8db5c0d09c712a9c8e952e5488ee739c07d54eb99f84d36188823ea6aa9f0df0',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_1.path],
      start: 45_283,
      end: 45_335,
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
    originalSha256: '5d9303a143eafa24f21dea8a57b6017990a86c86fe96307bf1cddb946abb8bac',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_1.stream],
      start: 40_311,
      end: 40_377,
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
    originalSha256: '5d9303a143eafa24f21dea8a57b6017990a86c86fe96307bf1cddb946abb8bac',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_1.escape],
      start: 20,
      end: 4946,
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
    originalSha256: '8db5c0d09c712a9c8e952e5488ee739c07d54eb99f84d36188823ea6aa9f0df0',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_1.telemetry],
      start: 45_341,
      end: 69_626,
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
    originalSha256: '8db5c0d09c712a9c8e952e5488ee739c07d54eb99f84d36188823ea6aa9f0df0',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_1.telemetryExternal],
      start: 44_993,
      end: 45_111,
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
