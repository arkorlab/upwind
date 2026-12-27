// node check.mjs <application> [origin]: asks a served application what each case is about.
const [app, origin = 'http://127.0.0.1:8787'] = process.argv.slice(2);

async function ask(path, headers = {}) {
  try {
    const response = await fetch(origin + path, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });
    return {
      status: response.status,
      location: response.headers.get('location'),
      body: await response.text(),
    };
  } catch (error) {
    return { status: 0, location: null, body: String(error) };
  }
}

const has = (text) => (answer) => answer.status === 200 && answer.body.includes(text);

/** Application -> [what Next.js does, path, headers, whether the answer is that]. */
const CASES = {
  'pages-router': [
    ['a path of the build', '/post/known', {}, has('known')],
    ['the fallback of a path that is not (fallback: true)', '/post/new', {}, has('loading')],
    ['renderToString of react-dom/server', '/render', {}, has('hello')],
    ['middleware left out where its `has` header is missing', '/', {}, has('index')],
    [
      'middleware run where it is there',
      '/',
      { 'x-only-with-this-header': '1' },
      has('middleware'),
    ],
  ],
  'i18n-locale-false': [
    ['a redirect with `locale: false`, under a locale', '/sv/old', {}, (a) => a.location === '/sv'],
    ['the same for the default locale, unprefixed', '/old', {}, (a) => a.location === '/sv'],
  ],
  'cache-components-minimal': [
    ['the static shell and the dynamic part', '/', { 'x-name': 'one' }, has('dynamic <!-- -->one')],
    ['the same again', '/', { 'x-name': 'two' }, has('dynamic <!-- -->two')],
    ['a path of the build', '/known', { 'x-name': 'three' }, has('dynamic <!-- -->three')],
    ['a path that is not', '/new', { 'x-name': 'four' }, has('dynamic <!-- -->four')],
    ['the same again', '/new', { 'x-name': 'five' }, has('dynamic <!-- -->five')],
    ['a third time', '/new', { 'x-name': 'six' }, has('dynamic <!-- -->six')],
    ['another path that is not', '/newer', { 'x-name': 'seven' }, has('dynamic <!-- -->seven')],
    [
      'a page of its path alone, a path of the build',
      '/static/known',
      {},
      has('slug <!-- -->known'),
    ],
    ['the same page, a path that is not', '/static/new', {}, has('slug <!-- -->new')],
    ['the same again', '/static/new', {}, has('slug <!-- -->new')],
    ['a third time', '/static/new', {}, has('slug <!-- -->new')],
  ],
  'cache-components-blocking': [
    ['a path of the build', '/known', {}, has('slug <!-- -->known')],
    ['a path that is not', '/new', {}, has('slug <!-- -->new')],
    ['the same again', '/new', {}, has('slug <!-- -->new')],
    ['a third time', '/new', {}, has('slug <!-- -->new')],
    ['another path that is not', '/newer', {}, has('slug <!-- -->newer')],
  ],
  'edge-route': [
    ['a page of the Node.js runtime', '/', {}, has('node.js page')],
    ['a route of the Edge runtime', '/api/edge', {}, has('edge')],
  ],
  'custom-error': [
    ['a page', '/', {}, has('index')],
    ['a missing page', '/missing', {}, (a) => a.status === 404],
  ],
};

for (const [what, path, headers, ok] of CASES[app]) {
  const answer = await ask(path, headers);
  const said =
    answer.location ??
    answer.body
      .replace(/<script[\s\S]*?<\/script>|<head[\s\S]*?<\/head>/g, '')
      .replace(/\s+/g, ' ')
      .slice(0, 110);
  console.log(`${ok(answer) ? 'PASS' : 'FAIL'}  ${what}: GET ${path} -> ${answer.status} ${said}`);
}
