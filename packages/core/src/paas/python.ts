import type { DeploymentBundle } from '../bundle/schema.ts';

/**
 * A private Fetcher for this deployment's Python Functions (`functions.python`), which a host binds
 * to the first app Function alone: the only one that forwards to them.
 */
export const PYTHON_BINDING = 'UPWIND_PYTHON';

/**
 * The header that names the Python Function a forwarded request is for, by the pathname of its
 * route. The app Function sets it on every request it forwards, over whatever a client sent.
 */
export const PYTHON_ENTRY_HEADER = 'x-upwind-python-entry';

/** The environment variable a host starts the Python server with its control token in. */
export const PYTHON_CONTROL_TOKEN_ENV = 'UPWIND_CONTROL_TOKEN';

/** Whether a deployment has Python Functions: one with Python routes has, and only one with them. */
export function hasPythonFunctions(bundle: Pick<DeploymentBundle, 'functions'>): boolean {
  return bundle.functions.python !== undefined;
}
