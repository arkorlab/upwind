export const localeCookie = 'locale';

export type Locale = 'en' | 'ja';

export function isLocale(value: string | undefined): value is Locale {
  return value === 'en' || value === 'ja';
}

export function preferredLocale(cookie: string | undefined, acceptLanguage: string | null): Locale {
  if (isLocale(cookie)) return cookie;

  let result: Locale = 'en';
  let highestQuality = 0;
  for (const entry of (acceptLanguage ?? '').split(',')) {
    const [tag, ...parameters] = entry.trim().toLowerCase().split(';');
    const language = tag.trim().split('-')[0];
    if (!isLocale(language)) continue;

    const weight = parameters.map((part) => part.trim()).find((part) => /^q\s*=/.test(part));
    const quality = weight === undefined ? 1 : Number(weight.slice(weight.indexOf('=') + 1));
    if (quality === 1) return language;
    if (quality > highestQuality && quality < 1) {
      highestQuality = quality;
      result = language;
    }
  }
  return result;
}
