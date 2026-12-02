import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import '../globals.css';

export const metadata: Metadata = {
  title: 'アイコン工房 · Arkor で動く Go',
  description:
    'Go言語製 Route Handler (WASM) を持つNext.js アプリです。好きな言葉を入力して、左右対称のピクセルアイコンを作りましょう。',
};

export default function JapaneseLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
