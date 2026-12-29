/**
 * A build served on this machine as it is served deployed (`startStack`), what every deployment's
 * edge has to answer of it (`checkStack`), and the pieces a stack is made of, for a harness that
 * composes one otherwise.
 */
export {
  assertHostOnly,
  type BundledWorker,
  bundleWorker,
  type BundleWorkerOptions,
} from './bundle.ts';
export {
  type CheckFailure,
  type CheckOptions,
  type CheckPhase,
  type CheckProgress,
  type CheckResult,
  checkStack,
} from './check.ts';
/** A body undone of its codings, for a command that reads a document an application answers coded. */
export { decodedBody } from './decoding.ts';
export {
  deploymentFunctions,
  type DeploymentFunctions,
  type FunctionBindings,
} from './functions.ts';
export { type LocalGate } from './gates.ts';
export { checkOnDemand, type OnDemandResult } from './on-demand.ts';
export { bundleStackScripts, type StackScripts } from './stack-scripts.ts';
export {
  type CspNonceSetting,
  type LocalStack,
  type LocalStorage,
  type ServedStack,
  type StackOptions,
  startStack,
} from './stack.ts';
/** How long an answer's headers may be, for a command that reads one with `node:http` as well. */
export { ANSWER_HEADER_BYTES } from './reading.ts';
export { agentTarget } from './target.ts';
export { type CheckShard } from './sharding.ts';
/**
 * How the check's desktop browser navigates to a page: its agent, client hints, language and what
 * it accepts — for a command that asks a page as a browser does, as the check asks it.
 */
export { ROUTER_NAVIGATION as BROWSER_NAVIGATION } from './browser-samples.ts';
