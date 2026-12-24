import { ImageResponse } from 'next/og';

const MAX_TITLE_LENGTH = 80;

// A dynamic Open Graph image: the title comes from the query string, so nothing about it can be
// produced at build time.
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const title = (searchParams.get('title') ?? 'Hello').slice(0, MAX_TITLE_LENGTH);
  return new ImageResponse(
    <div
      style={{
        alignItems: 'center',
        background: '#0a0a0a',
        color: '#ffffff',
        display: 'flex',
        fontSize: 72,
        height: '100%',
        justifyContent: 'center',
        padding: 80,
        width: '100%',
      }}
    >
      {title}
    </div>,
    { height: 630, width: 1200 },
  );
}
