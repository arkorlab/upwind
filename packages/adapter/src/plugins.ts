import type { NextAdapter } from 'next';

import type { RuntimeTarget } from './native/target.ts';

// Next.js has already normalized the config here. For example, htmlLimitedBots is a string
// by the time the adapter sees it, even when next.config supplied a RegExp.
type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
type NextConfig = Parameters<ModifyConfig>[0];

export interface UpwindPluginContext {
  readonly phase: Parameters<ModifyConfig>[1]['phase'];
  readonly nextVersion: string;
  readonly projectDir: string;
  readonly target: RuntimeTarget;
}

/** Runs when Next.js loads the config. Each hook edits the same object in registration order. */
export interface UpwindPlugin {
  name: string;
  modifyConfig?: (config: NextConfig, context: UpwindPluginContext) => void | Promise<void>;
}

/** Adapter modules are often plain JavaScript. Check all registrations before any hook runs. */
export function checkedPlugins(value: unknown): readonly UpwindPlugin[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new TypeError('@stayingupwind/adapter: plugins must be an array');
  }
  return Array.from(value, (plugin: unknown, index): UpwindPlugin => {
    if (
      typeof plugin !== 'object' ||
      plugin === null ||
      !('name' in plugin) ||
      typeof plugin.name !== 'string' ||
      plugin.name.trim() === ''
    ) {
      throw new TypeError(`@stayingupwind/adapter: plugins[${String(index)}] needs a name`);
    }
    if (
      'modifyConfig' in plugin &&
      plugin.modifyConfig !== undefined &&
      typeof plugin.modifyConfig !== 'function'
    ) {
      throw new TypeError(
        `@stayingupwind/adapter: plugin "${plugin.name}" needs a function for modifyConfig`,
      );
    }
    return plugin as UpwindPlugin;
  });
}

export async function applyConfigPlugins(
  plugins: readonly UpwindPlugin[],
  config: NextConfig,
  context: UpwindPluginContext,
): Promise<void> {
  Object.freeze(context);
  for (const plugin of plugins) {
    try {
      await plugin.modifyConfig?.(config, context);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `@stayingupwind/adapter: plugin "${plugin.name}" failed in modifyConfig: ${detail}`,
        {
          cause: error,
        },
      );
    }
  }
}
