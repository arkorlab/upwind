/**
 * Who this site does not measure: a visitor in the European Union, or anywhere whose law holds
 * analytics to the same rule as the Union's.
 *
 * The site asks nobody for consent — there is no banner — so a visitor whose law would require one
 * is not measured at all: the analytics library is never started, no request goes to PostHog, and
 * nothing is written to the browser. That is a stronger promise than PostHog's own opt-out, which
 * still starts the library and still asks for feature flags (`/docs/privacy/data-collection`,
 * "Opting out doesn't affect: Feature flags"). A browser whose time zone excludes it does not
 * download the library either; one only the host's country excludes has downloaded it from this
 * site while asking, and never starts it (`client.ts`).
 *
 * Two signals decide it, and a visitor is measured only when both say yes:
 *
 * - **The country the host observed** for the request (`visitorCountry`), which is where the
 *   visitor's connection comes from. It has to be a country the host knows and this site measures:
 *   a host that names none is a no (`verdictAllows`). The site asks for it once per document
 *   (`app/wind/route.ts`), and the relay asks again on every request it would forward.
 * - **The time zone the browser reports** (`timeZoneExcluded`), which is where the visitor's
 *   device says it is: a visitor in the Union whose connection leaves from somewhere else.
 *
 * That is as far as a site can know where a visitor is. A device set to another zone, behind a
 * connection from another country, is measured as being where both of them say.
 *
 * Both lists are exact rather than `Europe/*`: Türkiye, Ukraine, Serbia and the other European
 * countries outside these regimes are measured like anywhere else.
 */

/**
 * ISO 3166-1 alpha-2, as Cloudflare and Vercel spell a country.
 *
 * - The 27 member states of the Union, and the outermost regions of it that carry codes of their
 *   own (French Guiana, Guadeloupe, Martinique, Réunion, Mayotte, Saint-Martin, Åland).
 * - The rest of the European Economic Area, where the GDPR applies as it does in the Union.
 * - The United Kingdom and its Crown Dependencies and Gibraltar (the UK GDPR and the laws modelled
 *   on it), and Switzerland (the revised Federal Act on Data Protection).
 * - `T1`, Cloudflare's code for a Tor exit: a connection that could come from anywhere, the Union
 *   included.
 */
const EXCLUDED_COUNTRIES: ReadonlySet<string> = new Set([
  // European Union
  'AT',
  'BE',
  'BG',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'HU',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
  // …its outermost regions and autonomous parts with codes of their own
  'AX',
  'GF',
  'GP',
  'MF',
  'MQ',
  'RE',
  'YT',
  // European Economic Area
  'IS',
  'LI',
  'NO',
  // The United Kingdom, its Crown Dependencies and Gibraltar; Switzerland
  'GB',
  'GG',
  'GI',
  'IM',
  'JE',
  'CH',
  // A Tor exit
  'T1',
]);

/**
 * The IANA time zones of the same places, with the older names a browser may still report.
 *
 * A browser reports one name for a zone, but which one depends on its copy of the time zone
 * database: `Europe/Amsterdam` and `Europe/Brussels` are one zone in IANA's current data and two in
 * CLDR's. Every spelling is listed, so neither answer slips through.
 */
const EXCLUDED_TIME_ZONES: ReadonlySet<string> = new Set([
  // European Union
  'Europe/Amsterdam',
  'Europe/Athens',
  'Europe/Berlin',
  'Europe/Bratislava',
  'Europe/Brussels',
  'Europe/Bucharest',
  'Europe/Budapest',
  'Europe/Busingen',
  'Europe/Copenhagen',
  'Europe/Dublin',
  'Europe/Helsinki',
  'Europe/Lisbon',
  'Europe/Ljubljana',
  'Europe/Luxembourg',
  'Europe/Madrid',
  'Europe/Malta',
  'Europe/Mariehamn',
  'Europe/Nicosia',
  'Europe/Paris',
  'Europe/Prague',
  'Europe/Riga',
  'Europe/Rome',
  'Europe/Sofia',
  'Europe/Stockholm',
  'Europe/Tallinn',
  'Europe/Vienna',
  'Europe/Vilnius',
  'Europe/Warsaw',
  'Europe/Zagreb',
  'Africa/Ceuta',
  'Asia/Famagusta',
  'Asia/Nicosia',
  'Atlantic/Azores',
  'Atlantic/Canary',
  'Atlantic/Madeira',
  // …its outermost regions
  'America/Cayenne',
  'America/Guadeloupe',
  'America/Marigot',
  'America/Martinique',
  'Indian/Mayotte',
  'Indian/Reunion',
  // European Economic Area
  'Arctic/Longyearbyen',
  'Atlantic/Reykjavik',
  'Europe/Oslo',
  'Europe/Vaduz',
  // The United Kingdom, its Crown Dependencies and Gibraltar; Switzerland
  'Europe/Belfast',
  'Europe/Gibraltar',
  'Europe/Guernsey',
  'Europe/Isle_of_Man',
  'Europe/Jersey',
  'Europe/London',
  'Europe/Zurich',
  // Old names the database still carries for the same places
  'CET',
  'EET',
  'Eire',
  'GB',
  'GB-Eire',
  'Iceland',
  'MET',
  'Poland',
  'Portugal',
  'WET',
]);

/**
 * The header the host serving this request writes the visitor's country in, told by what that host
 * itself sets in the Functions it runs. Only that one header is read: every other host's is, here, a
 * header like any other — whatever the visitor chose to send.
 *
 * - On Arkor, which sets `ARKOR_RUNTIME` in every Function on either runtime and lets no project set
 *   it: `x-arkor-ip-country`. Its edge takes every `x-arkor-*` and `cf-*` header a client sent off
 *   the request, then writes this one from Cloudflare's `request.cf.country` — only when Cloudflare
 *   named a country. It hands `x-vercel-*` on as sent, so a visitor it names no country for would
 *   otherwise name their own there.
 * - On Vercel, which builds this site from the same commit and sets `VERCEL`:
 *   `x-vercel-ip-country`, Vercel's own.
 * - Anywhere else, none: no header there is one a host wrote, so no country is known.
 */
function countryHeader(): string | undefined {
  if (isSet(process.env['ARKOR_RUNTIME'])) {
    return 'x-arkor-ip-country';
  }
  if (isSet(process.env['VERCEL'])) {
    return 'x-vercel-ip-country';
  }
  return undefined;
}

function isSet(value: string | undefined): boolean {
  return value !== undefined && value !== '';
}

/** What the host's country says about a visitor. */
export type RegionVerdict = 'measure' | 'exclude' | 'unknown';

/** The visitor's country as the host observed it, or `undefined` when it named none it knew. */
export function visitorCountry(headers: Headers): string | undefined {
  const name = countryHeader();
  const value = name === undefined ? undefined : headers.get(name)?.trim().toUpperCase();
  // `XX` is Cloudflare's "no country": as good as no header at all.
  if (value === undefined || value === 'XX' || !/^[A-Z][A-Z0-9]$/u.test(value)) {
    return undefined;
  }
  return value;
}

export function verdictForCountry(country: string | undefined): RegionVerdict {
  if (country === undefined) {
    return 'unknown';
  }
  return EXCLUDED_COUNTRIES.has(country) ? 'exclude' : 'measure';
}

/**
 * Whether a verdict lets a request be measured. Only a country the host knows and this site
 * measures does. A country the host does not know is a no: this site has not asked for consent, so
 * it measures a visitor only where it knows it may.
 *
 * Except under the development server (`upwind dev`), which names no country and whose visitor is
 * the developer, whom every insight leaves out anyway (`TEST_HOSTNAME`). Read from `NODE_ENV`,
 * which Next.js writes into the browser's code and the server's alike: what a request says about
 * its own host — the URL a route handler is given — is not something a privacy rule can rest on.
 */
export function verdictAllows(verdict: RegionVerdict): boolean {
  return verdict === 'measure' || (verdict === 'unknown' && process.env.NODE_ENV === 'development');
}

/** Whether a browser's reported time zone places it where this site does not measure. */
export function timeZoneExcluded(timeZone: string | undefined): boolean {
  return timeZone !== undefined && EXCLUDED_TIME_ZONES.has(timeZone);
}
