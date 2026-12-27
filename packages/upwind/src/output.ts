/**
 * `--json`: a command's result as one JSON object on stdout, whether it succeeded or failed, and
 * everything else it would have printed on stderr — its progress, its warnings, and what a process
 * it starts writes, which a build started for a deploy is told to write there (`spawnBuild`).
 *
 * The object is written once, at the end, by the code that knows the exit code (`cli.ts`). Until
 * then stdout belongs to nothing else: `console.log` and its kin are sent to stderr, and so is
 * anything written to `process.stdout` directly. A run that throws still ends with an object, which
 * says it failed and why in the words a terminal would have shown.
 *
 * Nothing about it asks anything: a run with `--json` is one a program reads, and no prompt waits
 * on it.
 */

export type JsonValue =
  | boolean
  | number
  | string
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue | undefined };

interface Active {
  readonly command: string;
  readonly fields: Record<string, JsonValue | undefined>;
  /** Writes to the real stdout, and settles once what was written has left this process. */
  readonly write: (text: string) => Promise<void>;
  /** Puts the console and stdout back as they were. */
  readonly restore: () => void;
  written: boolean;
}

const state: { active: Active | undefined } = { active: undefined };

/** A value as JSON carries it: what `JSON.stringify` keeps of it, and nothing it drops. */
export function toJson(value: unknown): JsonValue {
  const text = JSON.stringify(value) as string | undefined;
  return JSON.parse(text ?? 'null') as JsonValue;
}

/** Whether this run prints its result as JSON. */
export function jsonOutput(): boolean {
  return state.active !== undefined;
}

/**
 * From now on, stdout is the result's alone. Everything that would be written there goes to stderr
 * instead, for the rest of the run.
 */
export function startJsonOutput(command: string): void {
  if (state.active !== undefined) {
    return;
  }
  const kept = { log: console.log, info: console.info, debug: console.debug };
  const { stdout, stderr } = process;
  const write = stdout.write.bind(stdout);
  state.active = {
    command,
    fields: {},
    write: async (text) => {
      await new Promise<void>((resolve) => {
        // Settled on an error too: a closed pipe is no reason for the run to wait or throw.
        write(text, () => {
          resolve();
        });
      });
    },
    restore: () => {
      Object.assign(console, kept);
      stdout.write = write;
    },
    written: false,
  };
  Object.assign(console, { log: console.error, info: console.error, debug: console.error });
  stdout.write = stderr.write.bind(stderr);
}

/** Fields of the result, set as the run learns them; a later value of a field wins. */
export function setJson(fields: Readonly<Record<string, JsonValue | undefined>>): void {
  if (state.active === undefined) {
    return;
  }
  Object.assign(state.active.fields, fields);
}

/** What was thrown, in the words a terminal would have shown. */
function messageOf(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'a value that is not an Error';
}

/**
 * Write the one result, with the exit code the run ends with and, where it threw, what it threw.
 * Once: a second call writes nothing. Settles once the result has left this process, so that a run
 * that ends with `process.exit` — a preview, an inspect — does not cut off a result too long for a
 * pipe's buffer.
 */
export async function finishJson(exitCode: number, error?: unknown): Promise<void> {
  const { active } = state;
  if (active === undefined || active.written) {
    return;
  }
  active.written = true;
  const result = {
    command: active.command,
    ok: exitCode === 0,
    exitCode,
    ...active.fields,
    ...(error !== undefined && { error: { message: messageOf(error) } }),
  };
  await active.write(`${JSON.stringify(result, undefined, 2)}\n`);
}

/** Put stdout back and forget the result; for a test, which runs more than one command in a process. */
export function resetJsonOutput(): void {
  state.active?.restore();
  state.active = undefined;
}
