export const metadata = {
  title: 'build-comparison: core',
  description: 'Static page, cookie-dependent page and dynamic OG image.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
