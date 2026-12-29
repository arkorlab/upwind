import { ciOf } from '@stayingupwind/telemetry';

/**
 * What `upwind preview --check` is doing while it does it, on stderr: the phase it is in — reading
 * the build, starting the stack, asking `deploy.checks`, asking the build's routes, files and
 * Functions — how long the run has taken, and, where the check says it, how many requests have been
 * judged. Starting the stack alone can take a minute, and a check that said nothing until it was
 * over looked like one that had hung.
 *
 * On a terminal it is one line, redrawn in place a few times a second. Anywhere else — a CI log, a
 * pipe, a file — it is a line when the phase changes and, in a long phase, one every half minute:
 * no control character, and no line per request. Nothing it prints is a result: the result is the
 * summary at the end, and `--json`'s object, which this never writes to.
 */

const REDRAW_MS = 250;
const HEARTBEAT_MS = 30_000;
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const CLEAR_LINE = '\r\u{1B}[2K';

/** How long, from milliseconds: `48 s`, `3 min 12 s`. */
function elapsed(ms: number): string {
  const seconds = Math.floor(ms / MS_PER_SECOND);
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  return minutes === 0
    ? `${String(seconds)} s`
    : `${String(minutes)} min ${String(seconds % SECONDS_PER_MINUTE)} s`;
}

export interface ProgressSink {
  readonly isTTY: boolean;
  readonly columns?: number | undefined;
  write(text: string): void;
}

export interface Progress {
  /**
   * The phase from now on, and what is known of how far it has got. Told the same phase again, only
   * how far it has got changes: it is said with the next redraw, or the next heartbeat.
   */
  phase(name: string, detail?: string): void;
  /** What is known of how far the phase has got, said with the next redraw or heartbeat. */
  detail(detail: string): void;
  /** A line of the run's own, printed whole above the progress line. */
  log(line: string): void;
  /** Whatever `print` prints, printed above the progress line, which is drawn again after it. */
  above(print: () => void): void;
  /** Stop: the progress line is cleared, and nothing more is drawn. */
  stop(): void;
  /** How long the run has taken, in ms. */
  elapsedMs(): number;
}

/** Whether progress may be drawn in place: a terminal, not a CI service's log that looks like one. */
export function drawsInPlace(
  stream: { readonly isTTY?: boolean },
  ci: boolean,
  term?: string,
): boolean {
  return stream.isTTY === true && !ci && term !== 'dumb';
}

export function stderrProgress(): Progress {
  return startProgress({
    isTTY: drawsInPlace(process.stderr, ciOf(process.env).isCi, process.env['TERM']),
    get columns() {
      return process.stderr.columns;
    },
    write: (text) => {
      process.stderr.write(text);
    },
  });
}

/** A wrapped line can't be erased with a single clear-line sequence. Prefer the phase
 * and clock over the live counters. The final report still prints every count. */
function fit(phase: string, detail: string, time: string, columns?: number): string {
  const full = `upwind: ${phase}${detail} (${time})`;
  if (columns === undefined || full.length < columns) return full;
  const clock = ` (${time})`;
  if (phase.length + clock.length < columns) return `${phase}${clock}`;
  const room = columns - clock.length - 2;
  return room > 0 ? `${phase.slice(0, room)}…${clock}` : time.slice(0, Math.max(0, columns - 1));
}

/** Follow a run's phases on `sink`, from `now()` on. */
export function startProgress(sink: ProgressSink, now: () => number = Date.now): Progress {
  const startedAt = now();
  const state = { name: '', detail: '', drawn: false, stopped: false, lastLine: startedAt };
  const text = (): string => {
    const detail = state.detail === '' ? '' : ` — ${state.detail}`;
    return fit(
      state.name,
      detail,
      elapsed(now() - startedAt),
      sink.isTTY ? sink.columns : undefined,
    );
  };
  const draw = (): void => {
    if (state.stopped || state.name === '') {
      return;
    }
    if (sink.isTTY) {
      sink.write(`${CLEAR_LINE}${text()}`);
      state.drawn = true;
    }
  };
  const line = (): void => {
    state.lastLine = now();
    sink.write(`${text()}\n`);
  };
  const timer = setInterval(
    () => {
      if (sink.isTTY) {
        draw();
      } else if (!state.stopped && now() - state.lastLine >= HEARTBEAT_MS) {
        line();
      }
    },
    sink.isTTY ? REDRAW_MS : HEARTBEAT_MS,
  );
  timer.unref();
  const clear = (): void => {
    if (state.drawn) {
      sink.write(CLEAR_LINE);
      state.drawn = false;
    }
  };
  return {
    phase: (name, detail = '') => {
      if (state.stopped) {
        return;
      }
      const changed = name !== state.name;
      state.name = name;
      state.detail = detail;
      // Off a terminal, a line for each phase, never one for each step of it.
      if (!changed) {
        return;
      }
      if (sink.isTTY) {
        draw();
      } else {
        line();
      }
    },
    detail: (detail) => {
      state.detail = detail;
    },
    log: (message) => {
      clear();
      sink.write(`${message}\n`);
      draw();
    },
    above: (print) => {
      clear();
      print();
      draw();
    },
    stop: () => {
      if (state.stopped) {
        return;
      }
      clearInterval(timer);
      clear();
      state.stopped = true;
    },
    elapsedMs: () => now() - startedAt,
  };
}
