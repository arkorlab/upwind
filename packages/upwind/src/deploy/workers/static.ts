import { answerRequest, type StaticEnv } from './static-site.ts';
import { table } from './static-table.mjs';

/**
 * The Worker of a site `upwind deploy --static-assets` makes: `answerRequest`, over the table of the
 * build it is uploaded beside. Apart from what it answers with, so that a test can give that a
 * table of its own.
 */
export default {
  fetch: (request, env) => answerRequest(table, request, env),
} satisfies ExportedHandler<StaticEnv>;
