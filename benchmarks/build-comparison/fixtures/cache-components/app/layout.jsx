export const metadata = {
  title: 'build-comparison: cache-components',
  description: 'Cache Components, a static shell, streamed dynamic content and tag revalidation.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
