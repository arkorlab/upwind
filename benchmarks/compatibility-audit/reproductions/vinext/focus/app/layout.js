import Link from 'next/link';

export default function Layout({ children }) {
  return (
    <html lang="en">
      <body>
        <Link href="/next">next</Link>
        <main>{children}</main>
      </body>
    </html>
  );
}
