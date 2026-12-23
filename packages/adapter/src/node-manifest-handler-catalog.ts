import type {
  NodeManifestHandlerLiteralSlot,
  NodeManifestHandlerReferenceGraphData,
} from './node-manifest-handler-graph.ts';
import { NEXT_16_4_4_HANDLER_REFERENCE } from './node-manifest-handler-reference-16-4-4.ts';
import { NEXT_16_4_5_HANDLER_REFERENCE } from './node-manifest-handler-reference-16-4-5.ts';
import { NEXT_16_4_6_HANDLER_REFERENCE } from './node-manifest-handler-reference-16-4-6.ts';
import { NEXT_16_5_0_HANDLER_REFERENCE } from './node-manifest-handler-reference-16-5-0.ts';
import { NEXT_16_5_1_HANDLER_REFERENCE } from './node-manifest-handler-reference-16-5-1.ts';
import { NEXT_16_5_2_HANDLER_REFERENCE } from './node-manifest-handler-reference-16-5-2.ts';
import { NEXT_16_5_3_HANDLER_REFERENCE } from './node-manifest-handler-reference-16-5-3.ts';
import { NEXT_16_4_3_HANDLER_REFERENCE } from './node-manifest-handler-reference.ts';
import { NEXT_16_4_4_UNMINIFIED_HANDLER_REFERENCE } from './node-manifest-handler-unminified-16-4-4-reference.ts';
import { NEXT_16_4_5_UNMINIFIED_HANDLER_REFERENCE } from './node-manifest-handler-unminified-16-4-5-reference.ts';
import { NEXT_16_4_6_UNMINIFIED_HANDLER_REFERENCE } from './node-manifest-handler-unminified-16-4-6-reference.ts';
import { NEXT_16_5_0_UNMINIFIED_HANDLER_REFERENCE } from './node-manifest-handler-unminified-16-5-0-reference.ts';
import { NEXT_16_5_1_UNMINIFIED_HANDLER_REFERENCE } from './node-manifest-handler-unminified-16-5-1-reference.ts';
import { NEXT_16_5_2_UNMINIFIED_HANDLER_REFERENCE } from './node-manifest-handler-unminified-16-5-2-reference.ts';
import { NEXT_16_5_3_UNMINIFIED_HANDLER_REFERENCE } from './node-manifest-handler-unminified-16-5-3-reference.ts';
import { NEXT_16_4_3_UNMINIFIED_HANDLER_REFERENCE } from './node-manifest-handler-unminified-reference.ts';
import type { NativeNextRelease } from './node-next-release.ts';

/**
 * The handler module. Each release pins its own bytes (`node-next-release.ts`): 16.4.3 to 16.4.6
 * publish one module, and 16.5.0 to 16.5.3 another. A reference applies only to the release it was
 * compiled with (`nodeManifestHandlerProfileRelease`), and only where that release's bytes are the
 * ones it pins.
 */
export const NODE_MANIFEST_HANDLER_MODULE = 'dist/server/route-modules/pages/pages-handler.js';

export interface NodeManifestHandlerSourcePin {
  readonly relative: string;
  readonly sha256: string;
}
export interface NodeManifestHandlerProfile {
  readonly version: 1;
  readonly name: string;
  readonly exportName: 'getHandler';
  /** Independently qualified selected property in the compiled root registration. */
  readonly declaredExport: string;
  readonly reference: NodeManifestHandlerReferenceGraphData;
  /** Independently qualified, unchanged original Next sources, including the handler producer. */
  readonly sources: readonly NodeManifestHandlerSourcePin[];
  readonly literalSlots: readonly (NodeManifestHandlerLiteralSlot & {
    readonly origin: {
      readonly kind:
        | 'compiler-relative-next-source-directory'
        | 'compiler-relative-next-source-directory-with-trailing-slash';
      readonly relative: string;
    };
  })[];
}

function immutable<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}
/**
 * Each reference with the release it was compiled with. A later release may publish an earlier
 * one's handler module, as 16.4.4 to 16.4.6 do 16.4.3's and 16.5.1 to 16.5.3 do 16.5.0's, while the
 * handler group compiled from it carries the release's own version; so a reference applies to its
 * own release alone, never to another that publishes the same module.
 */
const COMPILED_WITH: readonly (readonly [
  NativeNextRelease['version'],
  NodeManifestHandlerProfile,
])[] = [
  ['16.4.3', NEXT_16_4_3_HANDLER_REFERENCE],
  ['16.4.3', NEXT_16_4_3_UNMINIFIED_HANDLER_REFERENCE],
  ['16.4.4', NEXT_16_4_4_HANDLER_REFERENCE],
  ['16.4.4', NEXT_16_4_4_UNMINIFIED_HANDLER_REFERENCE],
  ['16.4.5', NEXT_16_4_5_HANDLER_REFERENCE],
  ['16.4.5', NEXT_16_4_5_UNMINIFIED_HANDLER_REFERENCE],
  ['16.4.6', NEXT_16_4_6_HANDLER_REFERENCE],
  ['16.4.6', NEXT_16_4_6_UNMINIFIED_HANDLER_REFERENCE],
  ['16.5.0', NEXT_16_5_0_HANDLER_REFERENCE],
  ['16.5.0', NEXT_16_5_0_UNMINIFIED_HANDLER_REFERENCE],
  ['16.5.1', NEXT_16_5_1_HANDLER_REFERENCE],
  ['16.5.1', NEXT_16_5_1_UNMINIFIED_HANDLER_REFERENCE],
  ['16.5.2', NEXT_16_5_2_HANDLER_REFERENCE],
  ['16.5.2', NEXT_16_5_2_UNMINIFIED_HANDLER_REFERENCE],
  ['16.5.3', NEXT_16_5_3_HANDLER_REFERENCE],
  ['16.5.3', NEXT_16_5_3_UNMINIFIED_HANDLER_REFERENCE],
];

/** Static, deeply frozen qualification boundary. Comparison DATA cannot populate this registry. */
export const NODE_MANIFEST_HANDLER_PROFILES: readonly NodeManifestHandlerProfile[] = immutable(
  COMPILED_WITH.map(([, profile]) => profile),
);
const RELEASE_OF: ReadonlyMap<NodeManifestHandlerProfile, NativeNextRelease['version']> = new Map(
  COMPILED_WITH.map(([release, profile]) => [profile, release]),
);

/** The release a catalog reference was compiled with; undefined for any other profile. */
export function nodeManifestHandlerProfileRelease(
  profile: NodeManifestHandlerProfile,
): NativeNextRelease['version'] | undefined {
  return RELEASE_OF.get(profile);
}
