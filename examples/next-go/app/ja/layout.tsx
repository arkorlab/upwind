import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import '../globals.css';

export const metadata: Metadata = {
  title: 'アイコン工房 · Arkor で動く Go',
  description:
    '名前や好きな言葉を、左右対称のピクセルアイコンに。Arkor 上の Next.js アプリが Go で PNG 画像を描きます。',
};

export default function JapaneseLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
