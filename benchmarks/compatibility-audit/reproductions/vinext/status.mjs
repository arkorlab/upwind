// GET all 54 requests in the production status corpus. Browser-only checks
// still need Jest. Do not follow redirects, and retain the actual Location.
export async function statuses(base) {
  const errors = ['not-found', 'unauthorized', 'forbidden', 'redirect', 'permanent-redirect'];
  const paths = [];
  for (const boundary of ['suspense', 'root']) {
    for (const first of errors)
      for (const second of errors) {
        if (first === second && !first.includes('redirect')) continue;
        paths.push('/precedence/' + [first, second, boundary].join('/'));
      }
  }
  for (const variant of ['with-suspense', 'without-suspense']) {
    for (const error of errors) paths.push('/' + variant + '/' + error);
  }
  const rows = [];
  for (const path of paths) {
    const response = await fetch(base + path, {
      headers: { Accept: 'text/html' },
      redirect: 'manual',
      signal: AbortSignal.timeout(90000),
    });
    const body = await response.text();
    rows.push({
      path,
      status: response.status,
      location: response.headers.get('location'),
      html: response.headers.get('content-type')?.includes('text/html') ?? false,
      first: body.includes('id="first-fallback"'),
      second: body.includes('id="second-fallback"'),
      suspense: body.includes('id="suspense-fallback"'),
    });
  }
  return rows;
}
