import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { EnvEntry } from '../client.ts';
import type { PreviewedTarget } from '../target.ts';
import { writeConfig } from './opennext.ts';
import { packageOf } from './project.ts';
import { applicationOf, nameOutput, outputConfig, viteConfig, withoutInspector } from './vinext.ts';

/**
 * An application another adapter built, served on this machine by that adapter's own local preview:
 * OpenNext's fills a local R2 and runs `wrangler dev`, and vinext's is Vite's, with Cloudflare's
 * plugin. Both serve on workerd, with every binding simulated beside it, as `upwind preview` does
 * for this adapter, and with no account.
 */

/** What the Worker is called: nothing of it leaves the machine. */
const NAME = 'dt';

export interface Preview {
  readonly file: string;
  readonly args: readonly string[];
  /**
   * What it says ahead of its address, once it has bound it. The port was free as it was chosen, and
   * another preview on this machine may have taken it since: only this one's own word tells them apart.
   */
  readonly ready: string;
}

/**
 * Give the built application its variables, and beside them the port it is served on. `next start` and
 * upwind's local stack both publish `PORT` to the application, and a fixture that fetches from itself
 * finds its own address by it (`on-demand-prerender-error-boundary`); no preview does. One the
 * application or its suite sets stays as it is.
 */
export function configurePreview(
  target: PreviewedTarget,
  root: string,
  given: readonly EnvEntry[],
  port: number,
): void {
  // First, so that one of the same name after it holds.
  const env = [{ name: 'PORT', value: String(port), secret: false }, ...given];
  if (target === 'opennext') {
    writeConfig(root, NAME, env, true);
  } else {
    const appDir = previewedIn(target, root);
    // A second preview, on another port, starts from what the build left and not from the first's.
    asBuilt(outputConfig(appDir));
    nameOutput(appDir, NAME, env);
    const file = viteConfig(appDir);
    asBuilt(file);
    writeFileSync(file, withoutInspector(readFileSync(file, 'utf8')));
  }
}

/** The directory an adapter previews its build in: where it was set up. */
export function previewedIn(target: PreviewedTarget, root: string): string {
  return target === 'opennext' ? packageOf(root) : applicationOf(root);
}

/** Put a file back as the build left it, which is as it is the first time. */
function asBuilt(file: string): void {
  const built = `${file}.built`;
  if (existsSync(built)) {
    copyFileSync(built, file);
  } else {
    copyFileSync(file, built);
  }
}

/** The adapter's preview command, on the ports given. */
export function previewCommand(
  target: PreviewedTarget,
  root: string,
  ports: { readonly server: number; readonly inspector: number },
): Preview {
  const bin = (name: string): string =>
    path.join(previewedIn(target, root), 'node_modules', '.bin', name);
  const server = String(ports.server);
  return target === 'opennext'
    ? {
        file: bin('opennextjs-cloudflare'),
        args: [
          'preview',
          '--ip',
          '127.0.0.1',
          '--port',
          server,
          '--inspector-port',
          String(ports.inspector),
        ],
        ready: 'Ready on ',
      }
    : {
        file: bin('vite'),
        args: ['preview', '--host', '127.0.0.1', '--port', server, '--strictPort'],
        ready: 'Local:',
      };
}

/** What a preview starts with beside what any server here does: nothing of it asks Cloudflare. */
export const PREVIEW_ENV: Readonly<Record<string, string>> = {
  CI: '1',
  CLOUDFLARE_CF_FETCH_ENABLED: 'false',
  WRANGLER_SEND_METRICS: 'false',
  WRANGLER_HIDE_BANNER: 'true',
  // OpenNext's preview starts wrangler through pnpm, in an application that may pin another manager.
  COREPACK_ENABLE_STRICT: '0',
  COREPACK_DEFAULT_TO_LATEST: '0',
};
