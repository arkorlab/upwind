export {
  type BlobRef,
  blobRefSchema,
  BUNDLE_VERSION,
  type BundleConfig,
  bundleBlobs,
  bundleConfigSchema,
  type CacheLifeProfile,
  cacheLifeProfileSchema,
  type DeploymentBundle,
  deploymentBundleSchema,
  type Entrypoint,
  type EntrypointKind,
  entrypointKindSchema,
  entrypointSchema,
  type Prerender,
  prerenderComputeSchema,
  prerenderResponseSchema,
  prerenderRouteTypeSchema,
  prerenderSchema,
  type Route,
  routeSchema,
  type Routing,
  routingSchema,
  type SourcePage,
  sourcePageSchema,
  type SourceMapKind,
  sourceMapKindSchema,
  type SourceMapRef,
  sourceMapSchema,
  type StaticFile,
  staticFileSchema,
  type FunctionModule,
  type FunctionModuleType,
  functionModuleSchema,
  functionModuleTypeSchema,
  functionSchema,
  type FunctionSpec,
  MIN_WORKER_COMPATIBILITY_DATE,
  WORKER_COMPATIBILITY_FLAGS,
  type WorkerCompatibilityFlag,
  workerCompatibilityDateSchema,
  workerCompatibilityFlagSchema,
  type WorkerFunctionSpec,
  type NodeContainerFunctionSpec,
  workerFunctionSchema,
  nodeContainerFunctionSchema,
  nodeContainerAbiSchema,
  nodeArtifactPathSchema,
  isNodeContainerFunction,
  NATIVE_FUNCTION_BUNDLE_VERSION,
  NATIVE_FUNCTION_SPLIT_BUNDLE_VERSION,
  MAX_APP_FUNCTIONS,
  ONE_PASS_BUNDLE_VERSION,
  ONE_PASS_SPLIT_BUNDLE_VERSION,
  SPLIT_BUNDLE_VERSION,
  workflowSchema,
  type WorkflowSpec,
} from './schema.ts';
export {
  type DocumentRewriteHint,
  documentRewriteHintSchema,
  documentRewriteHintsSchema,
  exclusiveRewriteHints,
  rewriteHintConflict,
  gateNameSchema,
  rewriteHintsOf,
  rootRewriteHintSchema,
  type RouteGates,
  routeGatesSchema,
  type RouteHas,
  routeHasSchema,
  splitFunctionNameSchema,
} from './carried.ts';
export { DEPLOYMENT_ID_PREFIX, deploymentIdSchema } from './deployment-id.ts';
export {
  PYTHON_VERSIONS,
  type PythonFunctionsSpec,
  type PythonVersion,
  pythonFunctionsSchema,
} from './function-contract.ts';
export { GO_PROXY_BUNDLE_VERSION, GO_PROXY_SPLIT_BUNDLE_VERSION } from './go-proxy-version.ts';
export { PRIMARY_FUNCTION } from './function-name.ts';
export { declaredRouteGates, gatedPathnamesOf, ROUTE_GATES_ENV } from './gates.ts';
export { type ManifestHead, manifestHead } from './head.ts';
export { type PackedPrerenders, packPrerenders, unpackPrerenders } from './packed-prerenders.ts';
export {
  appFunctions,
  functionOfEntrypoint,
  functionOfPrerender,
  functionOfRoute,
  isSplitBundle,
  placedRoutes,
} from './functions.ts';
export {
  isPagesDataPathname,
  isPagesDataRequestPath,
  pageOfDataPathname,
  pageOfPagesData,
  pagesDataPathnameUnder,
  pagesDataPathnameAtPrefix,
  underBasePath,
} from './pages-data.ts';
export { directOnDemandRoute, onDemandEntrypoints } from './on-demand.ts';
export { queryDependent } from './query.ts';
export { completeAppPageBody } from './page-bodies.ts';
export { partialFallbackUpgradeOf } from './partial-fallback.ts';
export { sharedShellPathname, terminalShellPathname } from './shared-shell.ts';
export {
  namesSpelledBy,
  type RouterNamed,
  type RouterNames,
  routerPathnames,
} from './router-names.ts';
export {
  type PrefetchSegment,
  prefetchSegments,
  type RoutePagesData,
  routePagesData,
  type RoutePayload,
  routePayloads,
} from './segments.ts';
export {
  isRouteParameter,
  isTemplate,
  placeholderSegments,
  requestedPathname,
  resolvedByName,
  routePathnameOf,
  standsForClass,
} from './spelling.ts';
export { documentPrerenders, primaryPrerenders } from './documents.ts';
export {
  foldedHeaderRulesOf,
  headerRulesOf,
  judgedHeaderRulesOf,
  routeHandlerPrerenders,
  type ServableOptions,
  type ServedRewrite,
  type ServingBundle,
} from './serving.ts';
export { readsAsWritten, spelledPrefixOf, spelledSegmentsOf } from './spelled-prefix.ts';
export { manifestI18nOf, routedPathsIn, routedPathsUnder } from './ruled-paths.ts';
export { type ShippedFileHeaders, shippedFileHeadersOf } from './file-headers.ts';
export {
  staticFileAssetPrefixOf,
  staticFileLocalesOf,
  travelsWithFunction,
} from './static-files.ts';

export {
  type ContainerDefinition,
  containerDefinitionSchema,
  CONTAINER_BUNDLE_VERSION,
  CONTAINER_SPLIT_BUNDLE_VERSION,
} from './containers.ts';
export {
  type DurableObjectDeclaration,
  durableObjectDeclarationSchema,
  durableObjectDeclarationsSchema,
  DURABLE_OBJECT_EXPORT,
  DURABLE_OBJECT_BUNDLE_VERSION,
  DURABLE_OBJECT_SPLIT_BUNDLE_VERSION,
} from './durable-objects.ts';

export { edgeServableRouteBodies, routeBodyUsesBuildHeaders } from './route-bodies.ts';

export {
  type CloudflareWorkflowDeclaration,
  cloudflareWorkflowDeclarationSchema,
  cloudflareWorkflowDeclarationsSchema,
  CLOUDFLARE_WORKFLOW_EXPORT,
  CLOUDFLARE_WORKFLOW_BUNDLE_VERSION,
  CLOUDFLARE_WORKFLOW_SPLIT_BUNDLE_VERSION,
} from './cloudflare-workflows.ts';

/**
 * What the runtime and the adapter ask of the application's own build, whose patterns are its own:
 * no budget bounds these, and what its fallback routes admit is worked out once for the build. A
 * host asks the same of a bundle it reads by the names without `own` (`./build-serving.ts`).
 */
export {
  edgeServableStaticPages as ownEdgeServableStaticPages,
  staticPagesPrivacyOf as ownStaticPagesPrivacyOf,
} from './static-pages.ts';
export {
  staticFallbackPageFor as ownStaticFallbackPageFor,
  staticFallbackPagesOf as ownStaticFallbackPagesOf,
  staticFallbackParametersFor,
  type StaticFallbackPage,
} from './fallback-pages.ts';

export {
  BuildPatternBudget,
  BuildPatternBudgetExceededError,
  BUILD_PATTERN_BUDGET,
} from './pattern-budget.ts';

export type { BuildPatternMatcher } from './pattern-matcher.ts';
export {
  cacheablePrerenders,
  completePrerenders,
  dynamicRouting,
  edgeServablePrerenders,
  edgeServableStaticPages,
  edgeServedRewrites,
  prerenderResponseHeaders,
  resumablePrerenders,
  shellHeaders,
  staticFallbackPageFor,
  staticFallbackPagesOf,
  staticPagePrivacyFor,
  staticPagesMembersOf,
  staticPagesPrivacyOf,
} from './build-serving.ts';
export {
  bodyHeaders,
  bodyTypeAllowed,
  narrowCacheControl,
  noTransform,
} from './route-body-record.ts';
export { htmlType, pageDataArtifact, pageHeaders } from './static-page-record.ts';
