import './globals.css';

import Link from 'next/link';

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav>
          <Link href="/">Home</Link> <Link href="/about">About</Link>
        </nav>
        <p id="layout-text">layout-0</p>
        {children}
      </body>
    </html>
  );
}
