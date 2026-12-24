import { fileURLToPath, pathToFileURL } from 'node:url';

// The matrix supplies the workspace's built adapter, without installing a published release.
const { createAdapter } = await import(pathToFileURL(process.env.UPWIND_MATRIX_ADAPTER).href);
export default createAdapter({
  workflowWorldModule: fileURLToPath(new URL('./world.mjs', import.meta.url)),
});
