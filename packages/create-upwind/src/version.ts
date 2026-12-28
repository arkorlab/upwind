import { readFile } from 'node:fs/promises';

/** The version to report and to pin in the app. A caret could let a later install pull in a
 * different release from the one the user chose, or different versions of the CLI and adapter. */
export async function ownVersion(): Promise<string | undefined> {
  try {
    const manifest: unknown = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    );
    if (
      typeof manifest === 'object' &&
      manifest !== null &&
      'version' in manifest &&
      typeof manifest.version === 'string'
    ) {
      return manifest.version;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
