import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import {
  type IncomingHttpHeaders,
  type IncomingMessage,
  request as httpRequest,
  type Server,
} from 'node:http';
import { text } from 'node:stream/consumers';

/** The native check's Server Actions: one a form posts, and where one that redirects is answered from. */

const REQUEST_MS = 20_000;
const HTTP_OK = 200;
const HTTP_SEE_OTHER = 303;
const PAGE = '/departures';

async function pageOf(site: URL, pathname: string): Promise<string> {
  const answer = await fetch(new URL(pathname, site), { signal: AbortSignal.timeout(REQUEST_MS) });
  const page = await answer.text();
  assert.equal(answer.status, HTTP_OK, `${pathname} answered ${page}`);
  return page;
}

/** An action a form posts without JavaScript, which writes what it was given to `actionMarker`. */
export async function formAction(site: URL, actionMarker: string): Promise<void> {
  const formPage = await pageOf(site, '/actions');
  const action = /name="(\$ACTION_ID_[^"]+)"/u.exec(formPage)?.[1];
  assert.ok(action !== undefined && action !== '', 'the form must carry a compiled Server Action');
  const form = new FormData();
  form.set(action, '');
  form.set('value', 'native-action-completed');
  const submitted = await fetch(new URL('/actions', site), {
    method: 'POST',
    body: form,
    redirect: 'manual',
    headers: { origin: site.origin },
    signal: AbortSignal.timeout(REQUEST_MS),
  });
  await submitted.body?.cancel();
  assert.equal(submitted.status, HTTP_SEE_OTHER);
  assert.equal(new URL(submitted.headers.get('location') ?? '', site).pathname, '/action-done');
  assert.equal(await readFile(actionMarker, 'utf8'), 'native-action-completed');
}

/**
 * Whether a request is one Next.js made for an action: for a payload, or with the token that vouches
 * for what the action invalidated. Nothing else of the fixture asks the control server for either.
 */
function carriesActionRequest(headers: IncomingHttpHeaders): boolean {
  return headers['rsc'] !== undefined || headers['x-next-revalidate-tag-token'] !== undefined;
}

/** The Server Action a form of the page posts to, by the form's `id`. */
function actionOf(page: string, form: string): string {
  const [, rest = ''] = page.split(`id="${form}"`, 2);
  const id = /\$ACTION_ID_([0-9a-f]+)/u.exec(rest)?.[1];
  assert.ok(id !== undefined, `the form ${form} must carry its compiled Server Action`);
  return id;
}

/** A `POST` of an action under the `Host` given, which Fetch does not let its caller name. */
async function act(
  site: URL,
  action: string,
  host: string,
): Promise<[IncomingHttpHeaders, string]> {
  const request = httpRequest(new URL(PAGE, site), {
    method: 'POST',
    headers: {
      'content-type': 'text/plain;charset=UTF-8',
      host,
      'next-action': action,
      origin: `http://${host}`,
    },
    signal: AbortSignal.timeout(REQUEST_MS),
  });
  request.end('[]');
  const [response] = (await once(request, 'response')) as [IncomingMessage];
  const body = await text(response);
  assert.equal(response.statusCode, HTTP_OK, `the action answered ${body}`);
  return [response.headers, body];
}

/**
 * Where a Server Action redirects, Next.js asks this server for the page in the action's own answer,
 * with the request's headers and, where it invalidated something, the token that vouches for it
 * (`runtime/src/action-redirects.ts`). It asks itself alone, for the host the client asked: not the
 * origin a route of it redirects on to, and not the host a client's `Host` names. The control server
 * is another origin, and may be sent no such request.
 */
export async function actionRedirects(site: URL, control: Server): Promise<void> {
  const address = control.address();
  assert.ok(address !== null && typeof address !== 'string');
  const foreign: string[] = [];
  const record = ({ headers, url = '' }: IncomingMessage): void => {
    if (carriesActionRequest(headers)) foreign.push(url);
  };
  control.on('request', record);
  const page = await pageOf(site, PAGE);
  for (const host of [site.host, 'tenant.example', `127.0.0.1:${String(address.port)}`]) {
    const [stayed, payload] = await act(site, actionOf(page, 'stay'), host);
    assert.match(String(stayed['x-action-redirect']), /^\/departed;/u);
    assert.ok(
      payload.includes(`native-departed:${host}`),
      'an action must answer with the page it redirects to, as the host the client asked',
    );
    const [left] = await act(site, actionOf(page, 'leave'), host);
    assert.match(String(left['x-action-redirect']), /^\/sign-in;/u);
  }
  control.off('request', record);
  assert.deepEqual(foreign, [], 'no other origin may be sent what an action carries');
}
