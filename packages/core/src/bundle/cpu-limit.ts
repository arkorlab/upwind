import * as z from '../schema/index.ts';

/**
 * The most CPU time Cloudflare lets one invocation of a Worker use, in milliseconds: five minutes,
 * against a default of 30 seconds (developers.cloudflare.com/workers/platform/limits/#cpu-time).
 */
export const MAX_FUNCTION_CPU_MS = 300_000;

/** A CPU limit a project may name for its Functions: whole milliseconds Cloudflare accepts. */
export const functionCpuMsSchema = z.number().int().min(1).max(MAX_FUNCTION_CPU_MS);

/**
 * What each invocation of the project's app Functions may use, as the project's configuration
 * names it (`functions.cpuMs`). Absent, the host gives its own default, which on Cloudflare is
 * 30 seconds of CPU time.
 */
export const functionLimitsSchema = z.strictObject({ cpuMs: functionCpuMsSchema });
export type FunctionLimits = z.infer<typeof functionLimitsSchema>;
