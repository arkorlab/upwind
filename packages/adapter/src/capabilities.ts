import { bundleConfigSchema } from '@stayingupwind/core/bundle';
import { judgesHtmlLimitedBotsPattern, writtenFromList } from '@stayingupwind/core/request';
import type { NextAdapterCapabilities } from 'next';

import { htmlLimitedBotsOf } from './bundle-config.ts';
import { carriedBypassFor } from './bypass-for.ts';
import type { BuildContext } from './collect.ts';

/**
 * What the adapter declares to Next.js 16.5 (`getCapabilities`), and what it holds a build to once
 * the outputs are written.
 *
 * Whether the deployment serves the agents `htmlLimitedBots` names an App Router page's prerender
 * (`supportsHtmlLimitedBotPrerenders`, Next.js 16.5): `next build` then leaves out of each such
 * prerender's `bypassFor` the user-agent condition it wrote from the list, and the platform renders
 * the page whole for such a visitor only where the stored document went out without its metadata
 * (`x-next-prelude-metadata: 0`). Nothing else of the outputs changes.
 *
 * The edge passes such a visitor on (`delegateDeferredMetadata`, in the edge's `document-handoffs.ts`)
 * and the runtime renders the page whole for it (`withheldOf`, in its `answers.ts`), each asking the
 * list only of a document so marked: on every other navigation the list is no longer run at all.
 */

/**
 * The longest list, in UTF-8 bytes, under which the capability is declared. Next.js's own platform
 * declares it under no longer one, and Next.js holds a deployment to that
 * (`test/e2e/app-dir/metadata-streaming-cache-components/custom-bots`, a list of about 4.2 KB that
 * keeps the condition); the edge runs no longer pattern either (`MAX_RUN_PATTERN_LENGTH`).
 */
const MAX_LIST_BYTES = 4096;

const encoder = new TextEncoder();

/** What `onBuildComplete` is handed that the build is held to: its config and its prerenders. */
type BuiltOutputs = Pick<BuildContext, 'config' | 'nextVersion'> & {
  readonly outputs: Pick<BuildContext['outputs'], 'prerenders'>;
};

/**
 * Whether the adapter declares `supportsHtmlLimitedBotPrerenders` for a build of this config: only
 * under Cache Components (`cacheComponents`), which is what partially prerenders an App Router
 * page and so writes the condition, as Next.js's own platform declares it; and only under a list
 * of at most `MAX_LIST_BYTES` that the bundle carries (`bundleConfigSchema`) and that the edge runs
 * itself (`judgesHtmlLimitedBotsPattern`). Under a list the edge would not run, every visitor that
 * names an agent would be passed on from a document so marked, where the condition kept in the
 * routes passes them on from every partially prerendered page, as before.
 *
 * The list is the one Next.js writes the condition from: the application's, or Next.js's own where
 * it names none (`config.htmlLimitedBots || HTML_LIMITED_BOT_UA_RE_STRING`).
 */
function servesBotsFromPrerenders(config: BuildContext['config']): boolean {
  if (!config.cacheComponents) {
    return false;
  }
  const pattern = htmlLimitedBotsOf(config);
  if (pattern === undefined) {
    return true;
  }
  return (
    encoder.encode(pattern).byteLength <= MAX_LIST_BYTES &&
    bundleConfigSchema.shape.htmlLimitedBots.safeParse(pattern).success &&
    judgesHtmlLimitedBotsPattern(pattern)
  );
}

/**
 * Whether the bundle says the build's routes leave the list's agents to the stored document
 * (`BundleConfig.htmlLimitedBotPrerenders`): the adapter declared the capability for the build
 * (`declared`, what `getCapabilities` returned), and no prerender carries the condition `next build`
 * writes from the list (`writtenFromList`). A release before 16.5 never asks, and keeps the
 * condition; one that asked and kept it all the same is not doing what it was told, and the bundle
 * then says nothing, with a warning: the edge and the runtime pass such a visitor on from every
 * partially prerendered page, as the condition in its routes still says to.
 */
export function botPrerendersOf(declared: boolean | undefined, ctx: BuiltOutputs): boolean {
  if (declared !== true) {
    return false;
  }
  const list = htmlLimitedBotsOf(ctx.config);
  const kept = ctx.outputs.prerenders.find((output) => {
    const conditions = carriedBypassFor(output.config.bypassFor) ?? [];
    return conditions.some((condition) => writtenFromList(condition, list));
  });
  if (kept === undefined) {
    return true;
  }
  console.warn(
    `@stayingupwind/adapter: Next.js ${ctx.nextVersion} was told this deployment serves the agents htmlLimitedBots names a prerender (supportsHtmlLimitedBotPrerenders), and still bypasses ${kept.pathname} for them. Such a visitor is passed on from every partially prerendered page instead, as the build's routes say.`,
  );
  return false;
}

/** What one adapter declares to Next.js, and what it holds the build it declared it for to. */
export interface DeclaredCapabilities {
  /**
   * `getCapabilities`: `supportsPrerenderMethodBypass` always (`carriedBypassFor`), and
   * `supportsHtmlLimitedBotPrerenders` as `servesBotsFromPrerenders` says of the config.
   */
  readonly declare: (config: BuildContext['config']) => NextAdapterCapabilities;
  /**
   * In `onBuildComplete`: whether the bundle says the routes leave the list's agents to the stored
   * document (`botPrerendersOf`), of what `declare` answered for this build — nothing, for a
   * release that never asks — which is then forgotten: one build at a time is what Next.js runs
   * with an adapter, and a build after it may come from a release that does not ask.
   */
  readonly botPrerendersOf: (ctx: BuiltOutputs) => boolean;
}

export function declaredCapabilities(): DeclaredCapabilities {
  let declared: boolean | undefined;
  return {
    declare: (config) => {
      declared = servesBotsFromPrerenders(config);
      return { supportsPrerenderMethodBypass: true, supportsHtmlLimitedBotPrerenders: declared };
    },
    botPrerendersOf: (ctx) => {
      const asked = declared;
      declared = undefined;
      return botPrerendersOf(asked, ctx);
    },
  };
}
