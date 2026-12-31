import { connection } from 'next/server';
import { ImageResponse } from 'next/og';

/**
 * `next/og` where the `vercel-og-webpack` patch lands. Webpack writes no chunk for the library's
 * Node.js build: the `import()` of it goes into this route's own file, and its trace names the one
 * of the library's two WebAssembly modules that build reads.
 *
 * `connection()` first, so the build does not render the image; the runner asks for it instead.
 */
export async function GET() {
  await connection();
  return new ImageResponse(
    (
      <div style={{ display: 'flex', fontSize: 48, width: '100%', height: '100%' }}>
        next-webpack
      </div>
    ),
    { width: 320, height: 160 },
  );
}
