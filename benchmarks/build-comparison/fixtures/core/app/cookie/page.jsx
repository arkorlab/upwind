import { cookies } from 'next/headers';

// Reading a cookie makes the route dynamic: it is rendered for each request, and what it says
// depends on who asked.
export default async function CookiePage() {
  const store = await cookies();
  const user = store.get('bench_user')?.value;
  return (
    <main>
      <h1 data-bench="cookie-title">Cookie page</h1>
      <p data-bench="cookie-greeting">{user ? `Hello, ${user}` : 'Hello, guest'}</p>
      <p>
        Rendered at <time data-bench="cookie-rendered-at">{new Date().toISOString()}</time>
      </p>
    </main>
  );
}
