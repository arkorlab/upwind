/**
 * The files Upwind's own configuration is written in, in the order the adapter looks for them
 * (`CONFIG_FILES` in its `project-config.ts`): the first that is there is the one read.
 * `vercel.json`, which the adapter looks for last, is not among them: only its crons are read, and
 * nothing a command asks for here is written there.
 *
 * Written down here too because a command asks whether there is one before it loads the project's
 * adapter, and without loading it where there is none; a test holds the two lists to each other.
 */
export const UPWIND_CONFIG_FILES = ['upwind.config.ts', 'upwind.jsonc', 'upwind.json'] as const;
