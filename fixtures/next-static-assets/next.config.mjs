import { createRequire } from 'node:module';
export default { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') };
