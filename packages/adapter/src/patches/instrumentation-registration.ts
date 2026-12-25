import { occurrencesOf, type Patch, Rewrite } from './types.ts';

/**
 * The project's `register`, finished before a route answers.
 *
 * Every route module has the instrumentation hook registered as it prepares a request
 * (`RouteModule.prepare`), and until 16.3 it did not wait for it: `ensureInstrumentationRegistered`
 * was called and its promise dropped. Under `next start` that cost nothing, since the server had
 * already awaited the same registration before it took a request. A Function has no such server: the
 * route module is what a request reaches first, so on 16.2 the first requests of an isolate were
 * answered while an asynchronous `register` was still running — a tracer not yet installed, a client
 * not yet connected — and a `register` that rejected was an unhandled rejection rather than a failure
 * anybody was told of.
 *
 * 16.3 awaits it there, for callers that go around the server as a Function does. This puts the same
 * `await` where 16.2 has none, and leaves a runtime that has its own as it is. A runtime where
 * neither is found is refused: a hook nobody waits for is not something a build would show.
 */

const NAME = 'instrumentation-registration';
/** The runtimes that hold a route module. `server.runtime.prod.js` is the server's own, unused here. */
const TARGET =
  // eslint-disable-next-line require-unicode-regexp -- a bundler filter: a Go regular expression
  /next-server\/(?:app-page|app-route|pages|pages-api)(?:-turbo)?(?:-experimental)?\.runtime\.prod\.js$/;
/** The hook's module loaded, and the registration called as a statement of its own right after. */
const DROPPED =
  /(?<load>ensureInstrumentationRegistered:(?<ensure>[\w$]+)\}=await [^;]{0,200}instrumentation-globals\.external\.js"[^;]{0,20};)(?=\k<ensure>\()/gu;
/** The same, awaited: at once in 16.3, and beside the call that defers its spans from 16.5. */
const AWAITED =
  /ensureInstrumentationRegistered:(?<ensure>[\w$]+)[,}][\s\S]{0,400}?[^\w$]await \k<ensure>\(/gu;

export const instrumentationRegistrationPatch: Patch = {
  name: NAME,
  target: TARGET,
  reaches: ['server-runtime'],
  apply(source, file) {
    const rewrite = new Rewrite(NAME, file, source);
    if (occurrencesOf(source, DROPPED) === 0 && occurrencesOf(source, AWAITED) === 1) {
      return {
        contents: source,
        edits: 0,
        notes: ['Next.js awaits the registration itself'],
      };
    }
    const result = rewrite.expand(
      DROPPED,
      '$<load>await ',
      1,
      'the registration of the instrumentation hook',
    );
    return {
      contents: result.contents,
      edits: result.edits,
      notes: ['a request waits for the instrumentation hook to register'],
    };
  },
};
