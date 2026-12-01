/** Alternate KV bytes for an immutable document view, when Brotli saves bytes. */
export function encodeDocumentManifestBrotli(
  serialized: string,
): Uint8Array<ArrayBuffer> | undefined;

/** Decode the document within the same size bound used to admit uncompressed manifests. */
export function decodeDocumentManifestBrotli(encoded: Uint8Array): Uint8Array<ArrayBuffer>;
