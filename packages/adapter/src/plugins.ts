import type { NextAdapter } from 'next';

import { externalizeDatabaseDrivers } from './database-pools.ts';
import type { RuntimeTarget } from './native/target.ts';

// Next.js has already normalized the config here. For example, htmlLimitedBots is a string
// by the time the adapter sees it, even when next.config supplied a RegExp.
type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
type Config = Parameters<ModifyConfig>[0];

// Next.js has already checked the build directory, separated dev output, derived the asset
// and image paths and loaded this adapter. It won't redo those steps after modifyConfig.
const FIXED_PATHS = ['distDir', 'distDirRoot', 'basePath', 'adapterPath'] as const;
type FixedPath = (typeof FIXED_PATHS)[number];
type NextConfig = Omit<Config, FixedPath> & Readonly<Pick<Config, FixedPath>>;

export interface UpwindPluginContext {
  readonly phase: Parameters<ModifyConfig>[1]['phase'];
  readonly nextVersion: string;
  /** Next.js 16.2 dev uses an absolute UPWIND_PROJECT_DIR from the launcher or falls back to cwd. */
  readonly projectDir: string;
  readonly target: RuntimeTarget;
}

/** Runs when Next.js loads the config. Each hook edits the same object in registration order. */
export interface UpwindPlugin {
  name: string;
  modifyConfig?: (config: NextConfig, context: UpwindPluginContext) => void | Promise<void>;
}

// Only a Workers build needs the compilers and the project's Phinbel config. Keep the import
// inside the hook so a failed load carries the same plugin name and cause as a failed edit.
const defaultPhinbel: UpwindPlugin = {
  name: 'phinbel',
  async modifyConfig(config, context) {
    if (context.target !== 'cloudflare' || context.phase !== 'phase-production-build') return;
    // Upwind already handles ssh2 with workerd's native compression. Bundling it through
    // Next instead would ship a second, JavaScript implementation in the Function.
    externalizeDatabaseDrivers(config, ['ssh2']);
    const { phinbel }: { phinbel: () => UpwindPlugin } = await import('#phinbel/upwind');
    const plugin = phinbel();
    await plugin.modifyConfig?.(config, context);
  },
};

/** Adapter modules are often plain JavaScript. Check all registrations before any hook runs. */
export function checkedPlugins(value: unknown = []): readonly UpwindPlugin[] {
  if (!Array.isArray(value)) {
    throw new TypeError('@stayingupwind/adapter: plugins must be an array');
  }
  const plugins = Array.from(value, (plugin: unknown, index): UpwindPlugin => {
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
  // Let project plugins declare externals first. An explicit registration keeps its own
  // options and position, including a configuration that disables every built-in rule.
  if (plugins.every(({ name }) => name !== defaultPhinbel.name)) plugins.push(defaultPhinbel);
  return plugins;
}

/** A plugin can reject with any value, including one whose string conversion throws. */
function failureDetail(error: unknown): string {
  try {
    return String(error instanceof Error ? error.message : error);
  } catch {
    return 'unprintable error';
  }
}

export async function applyConfigPlugins(
  plugins: readonly UpwindPlugin[],
  config: NextConfig,
  context: UpwindPluginContext,
): Promise<void> {
  Object.freeze(context);
  const paths = FIXED_PATHS.map((key) => [key, config[key]] as const);
  for (const plugin of plugins) {
    const { name } = plugin;
    try {
      await plugin.modifyConfig?.(config, context);
      for (const [key, original] of paths) {
        if (config[key] !== original) {
          const option = key === 'distDirRoot' ? 'distDir' : key;
          throw new Error(
            `${key} is already resolved by Next.js. Set ${option} in next.config instead.`,
          );
        }
      }
    } catch (error) {
      throw new Error(
        `@stayingupwind/adapter: plugin "${name}" failed in modifyConfig: ${failureDetail(error)}`,
        { cause: error },
      );
    }
  }
}
