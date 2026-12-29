/**
 * What `upwind build` and `upwind deploy` tell the adapter through the environment of the build
 * they run.
 *
 * Both build with the runtime cache's Function host in every Function, as a host that serves the
 * cache does; the adapter takes that host as an option (`cacheHostModule`), and a project names the
 * adapter in its own `next.config` — which outranks any adapter the environment names, so neither
 * command can name a configured one of its own. Each names the host instead, and the adapter's
 * default export reads it here: set, every Function the build makes carries the module at this
 * path, and a deploy's build also leaves its prefetch segments out of them for the edge to answer
 * (`UPWIND_UNSHIPPED_OUTPUTS_ENV`). Either leaves the largest bodies of its completed pages to the
 * host's bundle storage where a Function could not be uploaded with them
 * (`UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV`).
 */
export const UPWIND_CACHE_HOST_MODULE_ENV = 'UPWIND_CACHE_HOST_MODULE';

/**
 * The World the same two commands name for a project that uses Vercel's Workflow SDK, as the path of a
 * module the adapter takes for its `workflowWorldModule`: upwind's own, which `upwind preview` and
 * `upwind deploy` bind the Functions to. A build that does not use the SDK has nothing to register it
 * in, and is the same with it as without.
 */
export const UPWIND_WORKFLOW_WORLD_MODULE_ENV = 'UPWIND_WORKFLOW_WORLD_MODULE';

/**
 * The file where the adapter writes what it knows of a build and the CLI does not, for what `upwind
 * build` says at its end. A JSON object to a line.
 */
export const UPWIND_BUILD_NOTES_ENV = 'UPWIND_BUILD_NOTES';

/** The CLI sets this to `1` when the deployment target can route to split Workers. */
export const UPWIND_BUILD_SPLIT_ROUTING_ENV = 'UPWIND_BUILD_SPLIT_ROUTING';

/**
 * The CLI sets this to `1`, beside the one above, for a build it deploys or previews itself: the
 * adapter then splits the routes of an application no single Worker could take, and of one whose
 * project asks for it (`functions.split`). Every build the CLI runs has it said again, `1` or empty,
 * so that none takes it from the environment of another. A host that names its own cache host or
 * adapter is not told to split by size here: its adapter's `functions.split` says whether it does.
 */
export const UPWIND_BUILD_SPLIT_BY_SIZE_ENV = 'UPWIND_BUILD_SPLIT_BY_SIZE';

/**
 * The CLI sets this to `0`: what it deploys to runs no Function in a Node Container, so a build
 * whose routes load a native Node.js addon stops, and says what to use instead.
 */
export const UPWIND_BUILD_NODE_CONTAINERS_ENV = 'UPWIND_BUILD_NODE_CONTAINERS';

/** Which outputs the build leaves out of its Functions, beside a cache host named above. */
export const UPWIND_UNSHIPPED_OUTPUTS_ENV = 'UPWIND_UNSHIPPED_OUTPUTS';

/**
 * Which completed page bodies a build beside a cache host named above leaves to that host's bundle
 * storage, for its reader to answer (`unshippedPrerenderBodies`): unset or `auto`, the largest of
 * those of 16 KiB to 32 MiB, only in a build whose app Function would be over the size limit with
 * them, and no more than bring it within; `large`, all those of 1 to 32 MiB, in every build; `none`,
 * no body at all.
 */
export const UPWIND_UNSHIPPED_PRERENDER_BODIES_ENV = 'UPWIND_UNSHIPPED_PRERENDER_BODIES';

/**
 * The most a host takes an app Function at, in bytes, where that is less than the platform's limit:
 * a build beside a cache host named above, whose page bodies are left to the limit (`auto`), leaves
 * them out until every app Function fits this instead (`unshippedPrerenderBodies.limitBytes`).
 * Unset or empty, the platform's limit. A host's, set for every build it makes: neither command
 * sets it.
 */
export const UPWIND_FUNCTION_LIMIT_BYTES_ENV = 'UPWIND_FUNCTION_LIMIT_BYTES';
