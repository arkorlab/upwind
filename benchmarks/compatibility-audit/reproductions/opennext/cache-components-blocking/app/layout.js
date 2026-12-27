import { Suspense } from 'react';

export default function Layout({ children }) {
  return (
    <html lang="en">
      <Suspense>
        <body>{children}</body>
      </Suspense>
    </html>
  );
}
