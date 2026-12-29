import {
  DISPATCH_DEPLOYMENT_HEADER,
  DISPATCH_MISSING_HEADER,
  DISPATCH_ORIGIN_BINDING,
} from './protocol.ts';

/**
 * The Worker that hands a run's messages to the deployment the run is on: bound to the workflow
 * Function of every deployment that is kept, which only a Worker's own upload can bind it to, each
 * under its deployment's id.
 *
 * It is a Worker beside the World's own (`worker.ts`) so that a deploy, which adds a Function to it
 * every time, leaves the World as it is: uploading that one restarts the objects in it, and with them
 * every step a run is in the middle of.
 */

type DispatcherEnv = Readonly<Record<string, unknown>>;
type WorkflowFunction = Pick<Fetcher, 'fetch'>;

const GONE = 410;

function functionOf(env: DispatcherEnv, deploymentId: string | null): WorkflowFunction | undefined {
  const bound =
    deploymentId !== null && Object.hasOwn(env, deploymentId) ? env[deploymentId] : undefined;
  // The site's origin is bound beside them, as text.
  return typeof bound === 'object' ? (bound as WorkflowFunction) : undefined;
}

const dispatcher = {
  async fetch(request: Request, env: DispatcherEnv): Promise<Response> {
    const workflow = functionOf(env, request.headers.get(DISPATCH_DEPLOYMENT_HEADER));
    if (workflow === undefined) {
      return new Response(null, { status: GONE, headers: { [DISPATCH_MISSING_HEADER]: '1' } });
    }
    // No route of the build's is named: the Function has one alone, and takes a delivery at it.
    return workflow.fetch(new Request(String(env[DISPATCH_ORIGIN_BINDING]), request));
  },
};

export default dispatcher;
