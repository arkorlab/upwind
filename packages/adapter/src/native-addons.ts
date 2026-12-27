/** Next.js's existing per-entry trace; no package discovery or native module loading. */
export interface NativeAddonEntryTrace {
  readonly id: string;
  readonly assets: Readonly<Record<string, string>>;
  /** Ownership proof for entry files omitted by NFT; never additional shipped data files. */
  readonly importers?: readonly string[] | undefined;
}
