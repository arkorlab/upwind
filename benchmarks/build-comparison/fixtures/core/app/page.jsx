import { Counter } from './components/counter';
import { EDIT_TOKEN } from './edit-token';

// No request-time API is read here, so `next build` prerenders this page once. The timestamp is
// therefore the build's: the verifier requires it to predate the server's start and to be the same
// for every request.
export default function StaticPage() {
  return (
    <main>
      <h1 data-bench="static-title">Static page</h1>
      <p>
        Rendered at <time data-bench="static-rendered-at">{new Date().toISOString()}</time>
      </p>
      <p>
        Edit token <code data-bench="edit-token">{EDIT_TOKEN}</code>
      </p>
      <Counter />
      <nav>
        <a href="/cookie">Cookie page</a> · <a href="/og?title=Hello">OG image</a>
      </nav>
    </main>
  );
}
