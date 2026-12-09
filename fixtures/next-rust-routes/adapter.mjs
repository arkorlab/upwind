import { pathToFileURL } from 'node:url';

const { createAdapter } = await import(pathToFileURL(process.env.UPWIND_MATRIX_ADAPTER).href);
export default createAdapter({
  functions: { split: { maxMiB: 40, maxCodeMiB: 20, projects: 'opted-in' } },
});
