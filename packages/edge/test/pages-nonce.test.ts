import type { HeaderRule, ProjectManifest } from '@stayingupwind/core/manifest';
import {
  DOCUMENT_ASKED_HEADER,
  DOCUMENT_MADE_HEADER,
  documentMadeValue,
} from '@stayingupwind/core/paas';
import { EDGE_DEBUG_HEADER } from '@stayingupwind/core/request';
import { encodeUtf8 } from '@stayingupwind/core/util';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { serveFromPointer } from '../src/route.ts';
import type { EdgeContext } from '../src/strategies/context.ts';
import { fallbackEdgeFixture, LAZY_PATH } from './fallback-page-fixture.ts';
import { navigation } from './helpers/site.ts';
import { DATE, PATH, staticPageFixture } from './static-page-fixture.ts';

/**
 * Pages of the Pages Router in a project that handed CSP nonces over. None of them is the same to
 * every visitor then, so none is shared: one the build rendered is composed at the edge as every
 * other prerendered document is, and one it did not is the Function's.
 */

const CSP = 'content-security-policy';
const POLICY = "script-src 'self'";
const PAGE =
  '<!DOCTYPE html><html><head><script src="/_next/static/chunks/main.js" defer=""></script></head>' +
  '<body><div id="__next">hello</div>' +
  '<script id="__NEXT_DATA__" type="application/json">{"page":"/something"}</script></body></html>';

const NONCE = /^script-src 'self' 'nonce-([\w+/]{22}==)'$/u;

function rule(sourceRegex: string): HeaderRule[] {
  return [{ sourceRegex, headers: { [CSP]: POLICY } }];
}

/** A request the way a dispatcher routes it, with the project's nonces handed over. */
function served(
  fixture: { readonly edge: EdgeContext; readonly manifest: ProjectManifest },
  path: string,
): Promise<Response> {
  const { edge, manifest } = fixture;
  const request = navigation(path);
  return serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      ctx: edge.ctx,
      runtime: edge.runtime,
      host: edge.host,
      pointer: {
        v: 1,
        projectId: 'site',
        originHost: 'site.example',
        mode: 'edge',
        manifestId: edge.manifestId,
        policyId: edge.policy.id,
        app: edge.app,
        cspNonce: true,
        cspNonceMode: 'enforce',
        updatedAt: DATE,
      },
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    },
    {
      manifestLookup: Promise.resolve({ kind: 'found', value: manifest }),
      policyLookup: Promise.resolve({ kind: 'found', source: 'exact', policy: edge.policy }),
    },
  );
}

describe('a page of the Pages Router the build rendered', () => {
  it('goes out from the edge with a nonce of its own on each script', async () => {
    const fixture = await staticPageFixture({
      body: encodeUtf8(PAGE),
      headerRules: rule('^/something$'),
    });
    const first = await served(fixture, PATH);
    const second = await served(fixture, PATH);
    const [, nonce] = NONCE.exec(first.headers.get(CSP) ?? '') ?? [];
    const html = await first.text();

    expect(nonce).toBeDefined();
    expect(html.replaceAll(` nonce="${nonce}"`, '')).toBe(PAGE);
    expect(html.split(` nonce="${nonce}"`)).toHaveLength(3);
    expect(second.headers.get(CSP)).toMatch(NONCE);
    expect(second.headers.get(CSP)).not.toBe(first.headers.get(CSP));
    expect(first.headers.get('cache-control')).not.toContain('public');
    expect(first.headers.get(EDGE_DEBUG_HEADER)).toContain(';csp=nonce');
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });

  /** Nothing asks for a nonce there, and the page is served as every project's is, but unshared. */
  it('goes out from the edge as it is where no policy asks for one', async () => {
    const fixture = await staticPageFixture({ body: encodeUtf8(PAGE) });
    const response = await served(fixture, PATH);

    await expect(response.text()).resolves.toBe(PAGE);
    expect(response.headers.get(EDGE_DEBUG_HEADER)).not.toContain('csp=nonce');
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });
});

describe('a page of the Pages Router the build rendered none of', () => {
  it('is the Function’s, whose loading page is named as what the build wrote', async () => {
    const fixture = await fallbackEdgeFixture({ headerRules: rule('^/fallback-true/[^/]+$') });
    const made = documentMadeValue({ kind: 'stored' });

    fixture.dispatch.mockResolvedValueOnce(
      new Response(PAGE, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          [CSP]: POLICY,
          [DOCUMENT_MADE_HEADER]: made,
        },
      }),
    );

    const response = await served(fixture, LAZY_PATH);
    const [, nonce] = NONCE.exec(response.headers.get(CSP) ?? '') ?? [];
    const asked = fixture.dispatch.mock.calls[0]?.[1];

    expect(asked?.headers.get(DOCUMENT_ASKED_HEADER)).toBe('1');
    expect(nonce).toBeDefined();
    expect((await response.text()).split(` nonce="${nonce}"`)).toHaveLength(3);
    expect(response.headers.has(DOCUMENT_MADE_HEADER)).toBe(false);
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
  });
});
