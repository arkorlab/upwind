import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { packAll, succeed } from '../../../../packages/upwind/scripts/check-deploy-build.ts';

/**
 * The `upwind` a run deploys with: this checkout's packages, packed as a release packs them and
 * installed with npm, as a project outside this workspace installs one.
 *
 *   node src/account/install-upwind.ts --out <directory>
 *
 * The packages have to be built. The directory is what `ADAPTER_TEST_UPWIND_DIR` then names.
 */

const { values } = parseArgs({ options: { out: { type: 'string' } }, strict: true });
if (values.out === undefined) {
  throw new Error('install-upwind: --out is required');
}
const out = path.resolve(values.out);
const pack = (name: string): string => `file:./packages/${name}.tgz`;

await mkdir(out, { recursive: true });
await packAll(out);
await writeFile(
  path.join(out, 'package.json'),
  `${JSON.stringify(
    {
      name: 'deploy-tests-upwind',
      private: true,
      dependencies: { upwind: pack('upwind'), '@stayingupwind/adapter': pack('adapter') },
      // The command and the adapter name these by version, and they are this checkout's as well.
      overrides: {
        '@stayingupwind/core': pack('core'),
        '@stayingupwind/runtime': pack('runtime'),
      },
    },
    undefined,
    2,
  )}\n`,
);
// Without Next.js, which a deployment of a build that is there already has no use for.
succeed('npm', ['install', '--omit=peer', '--no-audit', '--no-fund'], out);
