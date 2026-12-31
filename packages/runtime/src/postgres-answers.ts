import { begin, lasting } from './per-request.ts';

/**
 * What postgres.js answers an application that may not wait for it: the request lasts until it is
 * there (`per-request.ts`).
 */

type Callable = (...args: unknown[]) => unknown;

/** A query, which `handler` runs as soon as it is awaited or told to run. */
interface Query extends Promise<unknown> {
  handler: Callable;
  resolve: Callable;
  reject: Callable;
  /** Set where its rows are handed over a few at a time, and nothing says that it is done. */
  readonly cursorFn?: unknown;
}

const SETTLING = ['resolve', 'reject'] as const;

function isQuery(value: Promise<unknown>): value is Query {
  return typeof Reflect.get(value, 'handler') === 'function';
}

/**
 * Has the request last from when `query` is run until it is settled. Its own `then` would run it,
 * and one of `Promise` would keep its failure from being reported where nobody handles it.
 */
function lastingQuery(query: Query): Query {
  query.handler = new Proxy(query.handler, {
    apply: (run, self, args): unknown => {
      if (typeof query.cursorFn !== 'function') {
        const end = begin();
        for (const name of SETTLING) {
          const settle = query[name];
          query[name] = (outcome) => {
            end();
            return Reflect.apply(settle, query, [outcome]);
          };
        }
      }
      return Reflect.apply(run, self, args);
    },
  });
  return query;
}

/** What a call of postgres.js hands back, for as long as which the request being served lasts. */
export function lastingAnswer(answer: unknown): unknown {
  if (!(answer instanceof Promise)) return answer;
  return isQuery(answer) ? lastingQuery(answer) : lasting(answer);
}
