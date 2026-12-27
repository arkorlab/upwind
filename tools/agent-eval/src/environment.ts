/**
 * The environment without what names a repository for Git, or the user's own configuration: a hook
 * that runs this exports `GIT_DIR`, and a commit would then be made there, whatever directory it is
 * run in.
 */
export function environment(): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  };
}
