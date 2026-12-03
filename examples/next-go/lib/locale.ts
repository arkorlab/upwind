export const localeCookie = 'locale';

export type Locale = 'en' | 'ja';

export function isLocale(value: string | undefined): value is Locale {
  return value === 'en' || value === 'ja';
}
