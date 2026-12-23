import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { default: adapter } = await import(pathToFileURL(process.env.UPWIND_MATRIX_ADAPTER).href);
export default {
  ...adapter,
  async onBuildComplete(ctx) {
    await adapter.onBuildComplete(ctx);
    // The matrix invokes the same native executable that a self-hosted adapter receives.
    await writeFile(
      path.join(ctx.distDir, 'go-proxy-executable.txt'),
      ctx.outputs.middleware.filePath,
    );
  },
};
