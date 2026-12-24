/** Probes both fixtures have: the scripts a page loads, and the source edit a build must carry. */
import { assetPaths, findFirst } from '../lib/html.ts';
import { NAVIGATION, request, SUBRESOURCE, transportFailure } from '../lib/http.ts';
import { type FeatureResult, guarded, type ProbeContext } from './feature.ts';

/** What a browser runs as a script, or applies as a stylesheet; it takes neither from HTML. */
const SCRIPT_TYPE = /^(?:application|text)\/(?:x-)?(?:java|ecma)script\b/iu;
const STYLE_TYPE = /^text\/css\b/iu;

/**
 * Every script and stylesheet the home page names answers, whole, non-empty and as one. A build
 * whose document renders and whose client files are missing is a page that never hydrates, and a
 * server may answer for a missing file with a page.
 */
export function probeAssets(context: ProbeContext): Promise<FeatureResult> {
  return guarded('assets', 'Client assets load', async (record) => {
    const page = await request(`${context.baseUrl}/`, { headers: NAVIGATION });
    const failure = transportFailure(page);
    if (!record.check('GET / succeeded', failure === undefined, failure ?? 'HTTP 200, complete')) {
      return;
    }
    const paths = assetPaths(page.text);
    const scripts = paths.filter((path) => !path.split(/[?#]/u)[0]?.endsWith('.css'));
    record.note('assets', paths);
    record.check(
      'the page names at least one script',
      scripts.length > 0,
      `${scripts.length} scripts, ${paths.length - scripts.length} stylesheets`,
    );
    for (const path of paths) {
      const asset = await request(`${context.baseUrl}${path}`, { headers: SUBRESOURCE });
      const assetFailure = transportFailure(asset);
      const type = asset.headers['content-type'] ?? 'no type';
      const expected = scripts.includes(path) ? SCRIPT_TYPE : STYLE_TYPE;
      record.check(
        `GET ${path}`,
        assetFailure === undefined && asset.body.length > 0 && expected.test(type),
        assetFailure ?? `${asset.body.length} bytes, ${type}`,
      );
    }
  });
}

/**
 * The page carries the token the harness last wrote into `app/edit-token.js`. This is what makes
 * the "one file changed" scenario honest: a build that finished quickly because it reused an
 * output from before the edit serves the old token and fails here.
 */
export function probeSourceEdit(context: ProbeContext): Promise<FeatureResult> {
  return guarded('source-edit', 'The build reflects the current source', async (record) => {
    const page = await request(`${context.baseUrl}/`, { headers: NAVIGATION });
    const failure = transportFailure(page);
    if (!record.check('GET / succeeded', failure === undefined, failure ?? 'HTTP 200, complete')) {
      return;
    }
    const served = findFirst(page.text, 'edit-token')?.text;
    record.note('served', served);
    record.check(
      'the served edit token is the one in the source',
      served === context.editToken,
      `served ${JSON.stringify(served)}, source has ${JSON.stringify(context.editToken)}`,
    );
  });
}
