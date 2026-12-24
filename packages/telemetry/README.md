# @stayingupwind/telemetry

What `upwind` and `create-upwind` report about how they are used, to PostHog, and how a developer
turns that off. Not published: both commands bundle it into the `dist` they ship.

A command starts one run as it begins (`startTelemetry`), and anything below it adds to that run
through `note`, `capture` and `captureException`, which do nothing where no run was started — so a
suite that calls a command's code directly reports nothing without being asked not to. A run
records `command started`, `command completed` as the process exits, and `$exception` for an error
it failed with, and hands them to a detached process that sends them while the command ends.

Telemetry is on unless `DO_NOT_TRACK`, `UPWIND_TELEMETRY_DISABLED`, `upwind telemetry disable` or
a run's own flag says otherwise; `UPWIND_TELEMETRY_DEBUG=1` prints what would be sent and sends
nothing. A copy run from this repository's sources sends nothing, and neither does a build whose
`POSTHOG_PROJECT_KEY` (`src/posthog.ts`) is empty.

[`docs/telemetry.md`](../../docs/telemetry.md) says everything an event carries. The suites here fix
the fields that describe the machine (`src/environment.ts`) and the project (`src/project.ts`), so
adding one there fails a test that names the page. The fields a command adds with `note` have no such
test: whoever adds one adds it to the page. An error is reported by its
kind, its Node.js code and the frames of public code in its stack, never by its message
(`src/errors.ts`).
