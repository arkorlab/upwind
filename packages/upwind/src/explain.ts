import type { DeployOptions, DestroyOptions, RollbackOptions } from './deploy/args.ts';
import { jsonOutput } from './output.ts';
import type { PreviewOptions } from './preview/args.ts';
import { terminal } from './terminal.ts';

/** Keep guidance off stdout so a pipe still gets just the command's output. */
export function explain(...lines: string[]): void {
  if (jsonOutput()) return;
  const screen = terminal(process.stderr);
  if (screen.interactive) {
    console.error(lines.map((line) => screen.indent(line)).join('\n'));
  } else {
    console.error(`upwind: ${lines.join('\n        ')}`);
  }
}

/** A dry run can still build locally and read the account. A build-only run stops earlier. */
export function explainDeploy(
  options: Pick<DeployOptions, 'dryRun' | 'prebuilt' | 'buildOnly' | 'staticAssets'>,
): void {
  if (options.buildOnly) {
    explain("We're building locally for later. Upwind won't access your Cloudflare account.");
    return;
  }
  if (options.dryRun) {
    explain(
      options.prebuilt
        ? "We'll use your existing build to show what would change."
        : "We'll build locally and show what would change.",
      options.staticAssets === true
        ? "Upwind won't access your Cloudflare account."
        : "If you're signed in, we'll check Cloudflare. Nothing there will change.",
    );
    return;
  }
  explain(
    options.prebuilt
      ? "We're deploying your existing build to Cloudflare."
      : "We'll build your app, then deploy it to Cloudflare.",
    'This can change what visitors see on your live site.',
  );
}

export function explainPreview(options: Pick<PreviewOptions, 'check' | 'crons'>): void {
  explain(
    options.check
      ? "We'll run your last build on local Workers, check it, then exit."
      : "We're starting local Workers. We'll print a URL for your last build.",
    options.crons
      ? 'With --crons, scheduled jobs run here too. Nothing gets deployed.'
      : 'Nothing gets deployed. Hang tight, this can take a minute.',
  );
}

export function explainInspect(): void {
  explain(
    "We'll request this path from your local build and show how it responds.",
    "Your live site won't get these requests.",
  );
}

export function explainRollback(options: Pick<RollbackOptions, 'to'>): void {
  explain(
    options.to === undefined
      ? "We'll check the previous deployment, then switch live traffic back if it passes."
      : "We'll check the deployment you chose, then switch live traffic to it if it passes.",
  );
}

export function storageNotice(includeStorage: boolean): string {
  return includeStorage
    ? '--include-storage also deletes managed D1 and KV data. R2 buckets must be empty to be deleted.'
    : 'Your account keeps its D1, KV and R2 storage.';
}

export function explainDestroy(options: Pick<DestroyOptions, 'yes' | 'includeStorage'>): void {
  if (options.yes) {
    explain(
      'This deletes the live site, its deployments and workflow runs from Cloudflare.',
      storageNotice(options.includeStorage),
    );
  }
}
