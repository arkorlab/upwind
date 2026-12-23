import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The blobs of the files a Function answers itself (`travelsWithFunction`), once each, in the order
 * the files come in. Every app Function carries all of them — including one that is a prerendered
 * body byte for byte, which a Function holding none of that body's routes would otherwise lack; each
 * Function carries a digest once (`distinct`).
 */
export async function staticBlobsOf(
  files: readonly { readonly blob: { readonly sha256: string } }[],
  outDir: string,
): Promise<{ sha256: string; bytes: Uint8Array }[]> {
  const blobs = new Map<string, { sha256: string; bytes: Uint8Array }>();
  for (const { blob } of files) {
    if (blobs.has(blob.sha256)) {
      continue;
    }
    const bytes = await readFile(path.join(outDir, 'blobs', blob.sha256));
    blobs.set(blob.sha256, { sha256: blob.sha256, bytes: new Uint8Array(bytes) });
  }
  return [...blobs.values()];
}
