/** Next.js 16.5.3: fixed reference DATA from the marker-free, independently compiled public Pages fixture. */
import type { NodeManifestWholeFactoryData } from './node-manifest-whole-factory-data.ts';

export const HANDLER_REFERENCE_IDS_16_5_3 = {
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
};

export const HANDLER_REFERENCE_FACTORIES_16_5_3: Readonly<
  Record<string, Omit<NodeManifestWholeFactoryData, 'canonical' | 'selectedOrdinal'>>
> = {
  handler: {
    version: 1,
    originalSha256: '3ec790f874b6dac8991d4a134d474ceb51f483c91b2aefed7201f67831f92142',
    factory: {
      ids: [
        HANDLER_REFERENCE_IDS_16_5_3.routeKind,
        HANDLER_REFERENCE_IDS_16_5_3.hoist,
        HANDLER_REFERENCE_IDS_16_5_3.handler,
      ],
      start: 4962,
      end: 40_095,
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
        id: HANDLER_REFERENCE_IDS_16_5_3.telemetryExternal,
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
        id: HANDLER_REFERENCE_IDS_16_5_3.telemetry,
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
        id: HANDLER_REFERENCE_IDS_16_5_3.stream,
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
        id: HANDLER_REFERENCE_IDS_16_5_3.escape,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 21_828,
            end: 21_837,
          },
        ],
      },
      {
        ordinal: 4,
        id: HANDLER_REFERENCE_IDS_16_5_3.path,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 28_390,
            end: 28_399,
          },
        ],
      },
      {
        ordinal: 5,
        id: HANDLER_REFERENCE_IDS_16_5_3.fresh,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 28_403,
            end: 28_412,
          },
        ],
      },
      {
        ordinal: 6,
        id: HANDLER_REFERENCE_IDS_16_5_3.noFallback,
        idType: 'number',
        occurrences: [
          {
            kind: 'import',
            start: 28_416,
            end: 28_425,
          },
        ],
      },
    ],
  },
  noFallback: {
    version: 1,
    originalSha256: '3ec790f874b6dac8991d4a134d474ceb51f483c91b2aefed7201f67831f92142',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_3.noFallback],
      start: 40_163,
      end: 40_307,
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
    originalSha256: '3ec790f874b6dac8991d4a134d474ceb51f483c91b2aefed7201f67831f92142',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_3.fresh],
      start: 40_385,
      end: 41_438,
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
    originalSha256: '9492e7dbe9e7bfdde80a8518d365b2edfbe40a72b43652dca3d6bc3be4005541',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_3.path],
      start: 45_291,
      end: 45_343,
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
    originalSha256: '3ec790f874b6dac8991d4a134d474ceb51f483c91b2aefed7201f67831f92142',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_3.stream],
      start: 40_313,
      end: 40_379,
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
    originalSha256: '3ec790f874b6dac8991d4a134d474ceb51f483c91b2aefed7201f67831f92142',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_3.escape],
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
    originalSha256: '9492e7dbe9e7bfdde80a8518d365b2edfbe40a72b43652dca3d6bc3be4005541',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_3.telemetry],
      start: 45_349,
      end: 69_634,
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
    originalSha256: '9492e7dbe9e7bfdde80a8518d365b2edfbe40a72b43652dca3d6bc3be4005541',
    factory: {
      ids: [HANDLER_REFERENCE_IDS_16_5_3.telemetryExternal],
      start: 45_001,
      end: 45_119,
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
