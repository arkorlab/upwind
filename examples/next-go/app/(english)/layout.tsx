import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import '../globals.css';

export const metadata: Metadata = {
  title: 'Identicon Studio · Go on Arkor',
  description:
    'Turn a name or a few words into a pixel icon. A Go handler in this Next.js app draws the PNG on Arkor.',
};

export default function EnglishLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
