/** Next.js's existing per-entry trace; no package discovery or native module loading. */
export interface NativeAddonEntryTrace {
  readonly id: string;
  readonly assets: Readonly<Record<string, string>>;
  /** Ownership proof for entry files omitted by NFT; never additional shipped data files. */
  readonly importers?: readonly string[] | undefined;
}

/** The addons among the files of the traces, each once. */
export function addonsIn(traces: readonly NativeAddonEntryTrace[]): string[] {
  const addons = new Set<string>();
  for (const { assets } of traces) {
    for (const file of Object.values(assets)) if (file.endsWith('.node')) addons.add(file);
  }
  return [...addons];
}
