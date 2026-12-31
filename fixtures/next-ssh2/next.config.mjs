/**
 * Next.js asks this of a project whose install compiled ssh2's addons, which its bundlers cannot put
 * in a chunk. For Workers the adapter says it, and the project need not.
 *
 * @type {import('next').NextConfig}
 */
export default process.env.UPWIND_BUILD_TARGET === 'node' ? { serverExternalPackages: ['ssh2'] } : {};
