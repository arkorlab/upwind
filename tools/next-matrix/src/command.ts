import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
/** 15 minutes: a fixture builds in a couple on a cold npm cache, and a hung one takes for ever. */
export const BUILD_TIMEOUT_MS = 900_000;
/** 64 MiB. `next build` is talkative, and Rolldown repeats a plugin's error once per bundle. */
const OUTPUT_LIMIT = 67_108_864;

export async function run(
  command: string,
  args: readonly string[],
  cwd: string,
  options: { readonly env?: Readonly<Record<string, string>>; readonly timeout?: number } = {},
): Promise<void> {
  await execFileAsync(command, [...args], {
    cwd,
    timeout: options.timeout ?? BUILD_TIMEOUT_MS,
    maxBuffer: OUTPUT_LIMIT,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: '1',
      UPWIND_TELEMETRY_DISABLED: '1',
      ...options.env,
    },
  });
}
