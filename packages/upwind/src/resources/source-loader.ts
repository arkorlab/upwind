import { readFileSync } from 'node:fs';
import nodeModule, { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { isNextRuntimeModule } from './next-module.ts';

type Transform = (url: string, source: string) => string;
const transforms: Transform[] = [];

export function registerNextTransform(transform: Transform): void {
  if (process.versions['bun'] === undefined) {
    // eslint-disable-next-line n/no-unsupported-features/node-builtins -- Synchronous hooks are available in the required Node 24.10 runtime.
    nodeModule.registerHooks({
      load(url, context, nextLoad) {
        const result = nextLoad(url, context);
        if (!isNextRuntimeModule(url) || result.source === undefined) return result;
        const source =
          typeof result.source === 'string'
            ? result.source
            : new TextDecoder().decode(result.source);
        const updated = transform(url, source);
        return updated === source ? result : { ...result, source: updated };
      },
    });
    return;
  }
  // Bun supports the CommonJS extension hook, but not Node's registerHooks.
  transforms.push(transform);
  if (transforms.length > 1) return;
  // eslint-disable-next-line @typescript-eslint/no-deprecated, sonarjs/deprecation -- Bun exposes synchronous CommonJS loaders through this Node compatibility API.
  const extensions = createRequire(import.meta.url).extensions;
  const original = extensions['.js'];
  extensions['.js'] = (module, file) => {
    const url = pathToFileURL(file).href;
    if (isNextRuntimeModule(url)) {
      const source = readFileSync(file, 'utf8');
      let contents = source;
      for (const apply of transforms) contents = apply(url, contents);
      if (contents !== source) {
        (module as NodeJS.Module & { _compile(code: string, filename: string): void })._compile(
          contents,
          file,
        );
        return;
      }
    }
    original(module, file);
  };
}
