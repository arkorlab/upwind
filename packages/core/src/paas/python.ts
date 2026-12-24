import type { DeploymentBundle } from '../bundle/schema.ts';

/**
 * A private Fetcher for this deployment's Python Functions (`functions.python`), which a host binds
 * to the first app Function alone: the only one that forwards to them.
 */
export const PYTHON_BINDING = 'UPWIND_PYTHON';

/**
 * The header that names the Python Function a forwarded request is for, by the pathname of its
 * route as `pythonEntryHeaderValue` spells it. The app Function sets it on every request it
 * forwards, over whatever a client sent.
 */
export const PYTHON_ENTRY_HEADER = 'x-upwind-python-entry';

/**
 * A route's pathname as `PYTHON_ENTRY_HEADER` carries it: percent-encoded as `encodeURI` encodes
 * it, so that a pathname of any characters is a header value a Worker can send (`/api/挨拶`,
 * `/api/100%`). The server decodes it as UTF-8 before it looks the function up.
 */
export function pythonEntryHeaderValue(pathname: string): string {
  return encodeURI(pathname);
}

/**
 * On a forwarded request whose upload has no length: `PYTHON_BODY_CHUNKED`, as the app Function put
 * the upload in chunks itself, inside the ones HTTP sends it in, and the server takes it out of
 * them. A Worker can end the request it sends with HTTP's last chunk even where the client broke the
 * upload off, so the last of the Function's own is what says that the upload is whole. The Function
 * sets it over whatever a client sent.
 */
export const PYTHON_BODY_HEADER = 'x-upwind-python-body';
export const PYTHON_BODY_CHUNKED = 'chunked';

/** The id of the entrypoint of a Python Function's route: one of no other kind of route's. */
export function pythonEntryId(pathname: string): string {
  return `python:${pathname}`;
}

/** The environment variable a host starts the Python server with its control token in. */
export const PYTHON_CONTROL_TOKEN_ENV = 'UPWIND_CONTROL_TOKEN';

/** Whether a deployment has Python Functions: one with Python routes has, and only one with them. */
export function hasPythonFunctions(bundle: Pick<DeploymentBundle, 'functions'>): boolean {
  return bundle.functions.python !== undefined;
}
