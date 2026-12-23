/** Why a deployment was refused: a code to branch on, beside the message that says why. */
export type DeployRefusalCode =
  | 'backend_unsupported'
  | 'bundle_invalid'
  | 'cache_scope_conflict'
  | 'policy_reserved';

export class DeployRefusalError extends Error {
  readonly code: DeployRefusalCode;

  constructor(message: string, options: ErrorOptions & { readonly code: DeployRefusalCode }) {
    super(message, options);
    this.name = 'DeployRefusalError';
    this.code = options.code;
  }
}
