import type { NodeHandler } from './app-module.ts';
import { keptFromBuild } from './generation-answers.ts';
import type { GenerationSource } from './generation-source.ts';
import { serveFromGeneration } from './generations.ts';
import type { RoutedInput } from './serve.ts';
import type { Store } from './store.ts';

/**
 * The answer from the entry's generation (`serveFromGeneration`), or else the caller's own
 * (`otherwise`), told whether the entry's record did not come in time where the entry is rendered
 * at a miss (`onRenderLeft`): a render the caller then makes for the request is one at a miss
 * (`answeredAtMiss`). And told where the entry's generation, kept past its expiry as its
 * regeneration failed, is a build's that leaves its output to the caller (`onKeptFromBuild`): the
 * caller's answer is then that kept generation's, and goes out as its own would (`keptFromBuild`).
 */
export async function servedOrOtherwise(
  input: RoutedInput,
  store: Store,
  asked: { readonly source: GenerationSource; readonly handler: NodeHandler },
  otherwise: (renderLeft: boolean) => Promise<Response>,
): Promise<Response> {
  const told = { renderLeft: false, kept: false };
  const source = {
    ...asked.source,
    onRenderLeft: () => {
      told.renderLeft = true;
    },
    onKeptFromBuild: () => {
      told.kept = true;
    },
  };
  const served = await serveFromGeneration(input, store, source, asked.handler);
  if (served !== undefined) {
    return served;
  }
  const answer = await otherwise(told.renderLeft);
  return told.kept ? keptFromBuild(answer) : answer;
}
