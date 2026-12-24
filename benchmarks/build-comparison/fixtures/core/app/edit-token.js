// The one file the "one file changed" scenario rewrites between builds. The harness replaces the
// value below with a token unique to the run, then requires the served page to carry that token,
// so a build that reused a stale output cannot pass as a fast success.
export const EDIT_TOKEN = 'bench-edit-initial';
