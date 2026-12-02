'use client';

import type { SubmitEvent } from 'react';

import type { Locale } from '../lib/locale';

function keepLocation(event: SubmitEvent<HTMLFormElement>) {
  const form = event.currentTarget;
  const target = new URL(form.action);
  target.search = location.search;
  target.hash = location.hash;
  form.action = target.href;
}

export default function LanguageChoice({ locale }: { locale: Locale }) {
  return (
    <form action={`/language/${locale}`} method="post" onSubmit={keepLocation}>
      <button type="submit" className="segmented-item" lang={locale}>
        {locale === 'en' ? 'English' : '日本語'}
      </button>
    </form>
  );
}
