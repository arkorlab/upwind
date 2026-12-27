/** Optional scale controls. Each generated file is a separate App Router page. */
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { findFirst, isHtml, isWholeDocument } from '../lib/html.ts';
import { NAVIGATION, request, transportFailure } from '../lib/http.ts';
import { type FeatureResult, guarded, type ProbeContext } from './feature.ts';

export type RouteProfile = 'static' | 'ssr';
export const ROUTE_COUNT = 32;
const ROOT = 'audit-routes';
const ROUTES = Array.from({ length: ROUTE_COUNT }, (_, i) => 'page-' + (i + 1));

export async function prepareRoutes(appDir: string, profile?: RouteProfile): Promise<void> {
  const directory = path.join(appDir, 'app', ROOT);
  if (existsSync(directory)) {
    throw new Error('Additional routes already exist. Prepare a fresh work directory.');
  }
  if (!profile) return;
  await mkdir(directory);
  const ssr = profile === 'ssr';
  for (const route of ROUTES) {
    const source = [
      ...(ssr ? ["import { cookies } from 'next/headers';"] : []),
      'export default async function Page() {',
      ...(ssr ? ["  const visitor = (await cookies()).get('bench_user')?.value;"] : []),
      '  return <main>',
      '    <h1 data-bench="route">' + route + '</h1>',
      '    <time data-bench="rendered">{new Date().toISOString()}</time>',
      ...(ssr ? ['    <p data-bench="visitor">{visitor}</p>'] : []),
      '  </main>;',
      '}',
      '',
    ].join('\n');
    await mkdir(path.join(directory, route));
    await writeFile(path.join(directory, route, 'page.jsx'), source, { flag: 'wx' });
  }
}

/** Require every route twice. A common catchall, wrong cookie or runtime render cannot pass. */
export function probeRoutes(context: ProbeContext, profile: RouteProfile): Promise<FeatureResult> {
  const ssr = profile === 'ssr';
  return guarded('routes-' + profile, 'Additional ' + profile + ' routes', async (record) => {
    record.note('serverStartedAtMs', context.serverStartedAtMs);
    for (const route of ROUTES) {
      const rendered: number[] = [];
      for (const visitor of ['first', 'second']) {
        const response = await request(context.baseUrl + '/' + ROOT + '/' + route, {
          headers: ssr ? { ...NAVIGATION, cookie: 'bench_user=' + visitor } : NAVIGATION,
        });
        const failure = transportFailure(response);
        const name = findFirst(response.text, 'route')?.text;
        const served = findFirst(response.text, 'visitor')?.text;
        const at = Date.parse(findFirst(response.text, 'rendered')?.text ?? '');
        rendered.push(at);
        const validRender = ssr
          ? served === visitor && at >= context.serverStartedAtMs
          : at < context.serverStartedAtMs && rendered[0] === at;
        record.check(
          route + ' ' + visitor,
          failure === undefined &&
            isHtml(response.headers['content-type']) &&
            isWholeDocument(response.text) &&
            name === route &&
            validRender,
          failure ?? JSON.stringify({ name, served, at, status: response.status }),
        );
      }
      record.note(route, rendered);
    }
  });
}
