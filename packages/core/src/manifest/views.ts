/** Immutable manifest digests a pointer may select for a document or an RSC request. */
export interface ManifestViews {
  readonly document?: string | undefined;
  readonly segment?: string | undefined;
  readonly flight?: string | undefined;
}
