import path from 'node:path';

import type { Plugin } from 'rolldown';

import { jsLiteral } from './codegen.ts';

/**
 * A host's modules in a class Worker: the Worker of a Durable Object class, or of a Cloudflare
 * Workflow class, that a host registered (`bundleWorkerClass`).
 *
 * Such a Worker carries the class's code and nothing else — no runtime, no instrumentation hook —
 * so a host that wants to see what the class does, an error reporter say, has nowhere to start
 * one, although the Worker's `env` holds the bindings it would need. With modules of the host's
 * named, the Worker's entry imports a prelude first, which imports each of them in the order given
 * and hands each one's `register` what it needs to know of the Worker: the class's kind, the name it
 * was registered under, and the Worker's `env`. The prelude is the entry's first import, so it is
 * evaluated, and every `register` has returned, before the class module's top level runs.
 *
 * `register` runs as the Worker's modules are evaluated, once per isolate and outside any request,
 * where workerd allows no I/O: a host keeps what it was handed for later. It is called synchronously
 * and inside a `try`, so a host whose `register` throws is logged and the class is defined as it
 * would have been. A module that throws as it is evaluated is not caught: it is the host's code and
 * the host's to fix, and nothing can catch it there short of not importing it.
 *
 * With none named, the entry is the one it has always been, and so is every byte the bundle makes.
 */

/** The id the prelude is bundled under: no file is read for it. */
const PRELUDE_PREFIX = '\0upwind-class-instrumentation:';

/** What a host's `register` is told of the Worker it runs in, besides its `env`. */
interface PreludeInfo {
  /** `durable-object` or `cloudflare-workflow`: how the build's record names the class's Function. */
  readonly kind: string;
  /** The name the class was registered under. */
  readonly name: string;
}

/**
 * Absolute paths, as the host named them; anything else is refused before a module is bundled. A
 * path named again is named once, at its first place: a module is evaluated once however often it
 * is imported, and its `register` is to be called as often.
 */
export function checkedHostModules(value: unknown, option: string): readonly string[] {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    !value.every(
      (file: unknown): file is string =>
        typeof file === 'string' && path.isAbsolute(file) && !file.includes('\0'),
    )
  ) {
    throw new TypeError(`@stayingupwind/adapter: ${option} must be absolute module paths`);
  }
  return [...new Set(value)];
}

/** What the prelude names the host module at `index` of the list. */
function hostBinding(index: number): string {
  return `host${String(index)}`;
}

/** The prelude's source: each host module imported in order, then each `register` called. */
function preludeSource(hosts: readonly string[], info: PreludeInfo): string {
  return [
    'import { env } from "cloudflare:workers";',
    ...hosts.map((host, index) => `import * as ${hostBinding(index)} from ${jsLiteral(host)};`),
    `const info = Object.freeze({ kind: ${jsLiteral(info.kind)}, name: ${jsLiteral(info.name)}, env });`,
    `for (const host of [${hosts.map((_, index) => hostBinding(index)).join(', ')}]) {`,
    '  if (typeof host.register === "function") {',
    '    try {',
    '      host.register(info);',
    '    } catch (error) {',
    `      console.error("upwind: a host's class instrumentation failed to register", error);`,
    '    }',
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * The prelude, as the entry `entryId` imports it, and the import that goes first in that entry;
 * `undefined` where the host named no module, which leaves the entry as it was.
 */
export function hostPrelude(
  entryId: string,
  hosts: readonly string[],
  info: PreludeInfo,
): { readonly plugin: Plugin; readonly statement: string } | undefined {
  if (hosts.length === 0) return undefined;
  const id = `${PRELUDE_PREFIX}${info.name}`;
  const source = preludeSource(hosts, info);
  return {
    plugin: {
      name: 'upwind-class-instrumentation',
      resolveId: (specifier, importer) => (specifier === id && importer === entryId ? id : null),
      load: (loaded) => (loaded === id ? source : null),
    },
    statement: `import ${jsLiteral(id)};\n`,
  };
}
