export const metadata = { title: 'Cache Components on Cloudflare Workers' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
