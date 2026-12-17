import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import '../globals.css';

export const metadata: Metadata = {
  title: 'パレット工房 · Arkor で動く Rust',
  description:
    'HEX カラーを入力して、Arkor 上の Rust Route Handler で 5 色の SVG パレットを生成できます。',
};

export default function JapaneseLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
