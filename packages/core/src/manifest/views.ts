/** Immutable manifest digests a pointer may select for a document or an RSC request. */
export interface ManifestViews {
  readonly document?: string | undefined;
  /** The verified KV sidecar for the document digest; the ordinary JSON stays available. */
  readonly documentEncoding?: 'br' | undefined;
  readonly segment?: string | undefined;
  readonly flight?: string | undefined;
}
