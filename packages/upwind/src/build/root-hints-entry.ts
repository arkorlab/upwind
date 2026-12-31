import { isMainThread } from 'node:worker_threads';

import { explainRootWarnings } from '../root-hints.ts';

// The build inherits the terminal directly. Explain warnings in Next.js itself so its output
// and color support stay intact. A forked renderer can inherit --import too.
if (isMainThread && process.argv[2] === 'build') {
  explainRootWarnings();
}
