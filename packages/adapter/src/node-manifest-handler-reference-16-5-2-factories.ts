/** Next.js 16.5.2: fixed reference DATA from the marker-free, independently compiled public Pages fixture. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_REFERENCE_IDS_16_5_2 = {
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
};

export const HANDLER_REFERENCE_FACTORIES_16_5_2: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: '381190543aea2fce2838da93e7381a3b8147ac7b51988d45b42a16b453125ec6',
    factory: {
      ids: [
        HANDLER_REFERENCE_IDS_16_5_2.routeKind,
        HANDLER_REFERENCE_IDS_16_5_2.hoist,
        HANDLER_REFERENCE_IDS_16_5_2.handler,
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
        id: HANDLER_REFERENCE_IDS_16_5_2.telemetryExternal,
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
        id: HANDLER_REFERENCE_IDS_16_5_2.telemetry,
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
        id: HANDLER_REFERENCE_IDS_16_5_2.stream,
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
        id: HANDLER_REFERENCE_IDS_16_5_2.escape,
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
        id: HANDLER_REFERENCE_IDS_16_5_2.path,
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
        id: HANDLER_REFERENCE_IDS_16_5_2.fresh,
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
        id: HANDLER_REFERENCE_IDS_16_5_2.noFallback,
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
    originalSha256: '381190543aea2fce2838da93e7381a3b8147ac7b51988d45b42a16b453125ec6',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_2.noFallback],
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
    originalSha256: '381190543aea2fce2838da93e7381a3b8147ac7b51988d45b42a16b453125ec6',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_2.fresh],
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
    originalSha256: 'ecd11d9041ea1b5c3cf3bd2df08f8fb8e35f21c70157b638fcc80223328c8f8f',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_2.path],
      start: 45_289,
      end: 45_341,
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
    originalSha256: '381190543aea2fce2838da93e7381a3b8147ac7b51988d45b42a16b453125ec6',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_2.stream],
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
    originalSha256: '381190543aea2fce2838da93e7381a3b8147ac7b51988d45b42a16b453125ec6',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_2.escape],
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
    originalSha256: 'ecd11d9041ea1b5c3cf3bd2df08f8fb8e35f21c70157b638fcc80223328c8f8f',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_2.telemetry],
      start: 45_347,
      end: 69_632,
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
    originalSha256: 'ecd11d9041ea1b5c3cf3bd2df08f8fb8e35f21c70157b638fcc80223328c8f8f',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_2.telemetryExternal],
      start: 44_999,
      end: 45_117,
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
