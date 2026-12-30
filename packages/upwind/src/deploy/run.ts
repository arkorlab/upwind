import { note } from '@stayingupwind/telemetry';

import { recordStage } from '../diagnostics.ts';
import { setJson } from '../output.ts';
import { resolveAccount } from './account.ts';
import { createCloudflareClient } from './cloudflare/client.ts';
import type { AccountScope } from './cloudflare/workers.ts';
import { type CloudflareCredentials, credentialsName } from './credentials.ts';
import type { DeployOutcome } from './outcome.ts';

/**
 * What `upwind deploy` is run with, and how it says where it has got to and what stops it: the same
 * for a deploy of the whole application (`command.ts`) and for one of a static site
 * (`static-assets-run.ts`).
 */

/** Where the run has got to: for telemetry, as it was, and for a failure's summary. */
export function stageIs(stage: string): void {
  note({ stage });
  recordStage(stage);
  setJson({ stage });
}

export function reportProblems(problems: readonly string[]): void {
  const things = problems.length === 1 ? 'one thing stops' : `${problems.length} things stop`;
  console.error(`upwind: ${things} this deployment:`);
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
}

/** What a run reaches Cloudflare with, and waits with; a test gives it fakes. */
export interface DeployIo {
  readonly fetch?: typeof fetch | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
  /** Told what a deploy that reached the account came to (`DeployOutcome`). */
  readonly observe?: ((outcome: DeployOutcome) => void) | undefined;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The account a run reaches with its credentials; nothing where it was given none. */
export async function scopeOf(
  credentials: CloudflareCredentials | undefined,
  io: DeployIo,
): Promise<AccountScope | undefined> {
  if (credentials === undefined) {
    return undefined;
  }
  const client = createCloudflareClient({
    apiToken: credentials.apiToken,
    fetch: io.fetch,
    now: io.now,
    sleep: io.sleep,
  });
  return {
    client,
    accountId: await resolveAccount(client, credentials.accountId, credentialsName(credentials)),
  };
}
