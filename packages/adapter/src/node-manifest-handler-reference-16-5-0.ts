import type { NodeManifestHandlerProfile } from './node-manifest-handler-catalog.ts';
/**
 * Next.js 16.5.0 getHandler reference: whole factories, never an export-name shortcut.
 * The public fixture has no SDK import, marker, or custom Turbopack configuration.
 * https://github.com/arkorlab/upwind/actions/runs/48065246781
 * Two offline Linux builds from the fixed image and the 16.5.0 lock produced identical source bytes.
 * Reference artifact ZIP SHA-256: bce726e4c8115984fb645f3f73eca981b09a7e7f166fb9b772f5139298d1cfa5.
 * An agent wrote this data from that artifact at the owner's request, an exception to the
 * producer README. The same steps first regenerated the 16.4.6 data from that run's 16.4.6
 * artifact, byte for byte.
 * Only the two exact NCC __dirname + '/' expressions have input-relative literal slots.
 * Their original published source pins and canonical AST paths are fixed below; every
 * other statement, directive, port, alias, and effect stays in the whole-factory digest.
 * Original source: https://github.com/vercel/next.js/tree/62f94d4a9a8fc30e79a6295413cfeba462ab75ac
 */
import { HANDLER_REFERENCE_IDS_16_5_0 } from './node-manifest-handler-reference-16-5-0-factories.ts';
import { HANDLER_REFERENCE_GRAPH_16_5_0 } from './node-manifest-handler-reference-16-5-0-graph.ts';

const freshAssignmentOrdinal = 3;
const telemetryAssignmentOrdinal = 4;

export const NEXT_16_5_0_HANDLER_REFERENCE: NodeManifestHandlerProfile = {
  version: 1,
  name: 'next-16.5.0-public-pages-handler',
  exportName: 'getHandler',
  declaredExport: 'f',
  reference: HANDLER_REFERENCE_GRAPH_16_5_0,
  sources: [
    {
      relative: 'dist/shared/lib/no-fallback-error.external.js',
      sha256: '2e641c2ce7efe466d03751134fefec1cfd752bb00060fc7273d6d6d26e723392',
    },
    {
      relative: 'dist/compiled/@opentelemetry/api/index.js',
      sha256: '79cdf1ce026102bf94b8b9beb667d8c8635d0f702c2f118f441699684e92c2de',
    },
    {
      relative: 'dist/compiled/fresh/index.js',
      sha256: '9cf9478dc7648e4ba9a973dcd928bd4a87600edb5c02f0eaf67dd42ae845da8e',
    },
    {
      relative: 'dist/server/route-modules/pages/pages-handler.js',
      sha256: 'ea9228213c0ac68034b880f2372f851a57c8cc3a59092a94237874178c40d945',
    },
  ],
  literalSlots: [
    {
      key: 'next-dir:dist/compiled/fresh/index.js',
      row: {
        runtime: 'next-16.5.0-public-pages',
        moduleId: HANDLER_REFERENCE_IDS_16_5_0.fresh,
      },
      path: [
        'callback',
        'body',
        'body',
        0,
        'expression',
        'callee',
        'body',
        'body',
        freshAssignmentOrdinal,
        'expression',
        'expressions',
        0,
        'right',
        'value',
      ],
      referenceValue:
        '/ROOT/node_modules/.pnpm/next@16.5.0_@types+node@24.19.2_react-dom@19.3.1_react@19.3.1__react@19.3.1/node_modules/next/dist/compiled/fresh/',
      origin: {
        kind: 'compiler-relative-next-source-directory-with-trailing-slash',
        relative: 'dist/compiled/fresh/index.js',
      },
    },
    {
      key: 'next-dir:dist/compiled/@opentelemetry/api/index.js',
      row: {
        runtime: 'next-16.5.0-public-pages',
        moduleId: HANDLER_REFERENCE_IDS_16_5_0.telemetry,
      },
      path: [
        'callback',
        'body',
        'body',
        0,
        'expression',
        'callee',
        'body',
        'body',
        telemetryAssignmentOrdinal,
        'expression',
        'right',
        'value',
      ],
      referenceValue:
        '/ROOT/node_modules/.pnpm/next@16.5.0_@types+node@24.19.2_react-dom@19.3.1_react@19.3.1__react@19.3.1/node_modules/next/dist/compiled/@opentelemetry/api/',
      origin: {
        kind: 'compiler-relative-next-source-directory-with-trailing-slash',
        relative: 'dist/compiled/@opentelemetry/api/index.js',
      },
    },
  ],
};
