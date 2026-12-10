/**
 * What the native manifest says of compression: `compress: false` where `next.config` sets it, and
 * nothing otherwise, as `next start` compresses unless told not to (`compression.ts`).
 */
export interface CompressField {
  readonly compress?: false;
}

export function compressField(config: { readonly compress?: boolean }): CompressField {
  return config.compress === false ? { compress: false } : {};
}
