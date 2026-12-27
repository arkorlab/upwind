import { BuildPatternBudgetExceededError } from '@stayingupwind/core/bundle';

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

/** What `judge` says of a build; one whose routing patterns cost more than it may is refused. */
export function refusingCostlyPatterns<T>(judge: () => T): T {
  try {
    return judge();
  } catch (error) {
    if (error instanceof BuildPatternBudgetExceededError) {
      throw new DeployRefusalError(error.message, { code: 'bundle_invalid', cause: error });
    }
    throw error;
  }
}
