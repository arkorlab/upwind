/** The options of the generated application, as a command line gives them. */
import { type AppOptions, DEFAULTS, routesOf, sharedOf, type Trigger, TRIGGERS } from './app.ts';
import { DENSITIES, type Density } from './modules.ts';

/** Which `parseArgs` option each number of the application is read from. */
const NUMBERS = {
  seed: 'seed',
  routes: 'routes',
  handlers: 'handlers',
  pages: 'pages',
  'page-routes': 'pageRoutes',
  'page-kib': 'pageKib',
  'route-modules': 'routeModules',
  'shared-modules': 'sharedModules',
  'shared-per-route': 'sharedPerRoute',
  'client-modules': 'clientModules',
  'shared-client-modules': 'sharedClientModules',
  'module-kib': 'moduleKib',
  'traced-files': 'tracedFiles',
} as const satisfies Record<string, keyof AppOptions>;
type NumberField = (typeof NUMBERS)[keyof typeof NUMBERS];

/** What cannot be nothing: a module runs one of its functions, and pages are pages of a route. */
const AT_LEAST_ONE: ReadonlySet<string> = new Set(['module-kib', 'page-routes']);

/**
 * How many bytes of a bundled Function come of a byte of these modules' source, about, with
 * Next.js 16.5's minifier: what `--server-mib` divides by. The size a build came to is measured
 * (`measure.ts`), and is what a result is reported by.
 */
const BUNDLED_PER_SOURCE_BYTE: Readonly<Record<Density, number>> = {
  dense: 0.64,
  mixed: 0.75,
  strings: 0.97,
};

export const APP_OPTIONS = {
  ...(Object.fromEntries(Object.keys(NUMBERS).map((name) => [name, { type: 'string' }])) as Record<
    keyof typeof NUMBERS,
    { type: 'string' }
  >),
  density: { type: 'string' },
  triggers: { type: 'string' },
  'server-mib': { type: 'string' },
} as const;

type Values = { readonly [name in keyof typeof APP_OPTIONS]?: string | undefined };

export function wholeNumber(name: string, value: string): number {
  const number = Number(value);
  const least = AT_LEAST_ONE.has(name) ? 1 : 0;
  if (!Number.isInteger(number) || number < least || value.trim() === '') {
    throw new Error(
      `--${name} takes a whole number from ${least}, and was given ${JSON.stringify(value)}`,
    );
  }
  return number;
}

function densityOf(value: string): Density {
  const density = DENSITIES.find((each) => each === value);
  if (density === undefined) {
    throw new Error(`--density is one of ${DENSITIES.join(', ')}, and was given ${value}`);
  }
  return density;
}

function triggersOf(value: string): Trigger[] {
  const names = value.split(',').filter((name) => name !== '' && name !== 'none');
  return names.map((name) => {
    const trigger = TRIGGERS.find((each) => each === name);
    if (trigger === undefined) {
      throw new Error(`--triggers takes ${TRIGGERS.join(', ')}, and was given ${name}`);
    }
    return trigger;
  });
}

/** How many modules of server code the routes import, each `moduleKib` of source. */
export function serverModules(options: AppOptions): number {
  const { answering } = routesOf(options);
  // Of the pool, those that some route picked: the others are written, and no bundle has them.
  const shared = new Set(answering.flatMap(({ name }) => sharedOf(options, name)));
  return (
    answering.length * options.routeModules + shared.size + options.routes * options.clientModules
  );
}

/** The options asked for, over the defaults; `--server-mib` decides how large each module is. */
export function appOptions(values: Values): AppOptions {
  const numbers: Partial<Record<NumberField, number>> = {};
  for (const [name, field] of Object.entries(NUMBERS)) {
    const value = values[name as keyof typeof NUMBERS];
    if (value !== undefined) numbers[field] = wholeNumber(name, value);
  }
  const options: AppOptions = {
    ...DEFAULTS,
    ...numbers,
    ...(values.density !== undefined && { density: densityOf(values.density) }),
    ...(values.triggers !== undefined && { triggers: triggersOf(values.triggers) }),
  };
  const target = values['server-mib'];
  if (target === undefined) return options;
  if (values['module-kib'] !== undefined) {
    throw new Error('--server-mib decides the size of each module: leave out --module-kib');
  }
  const modules = serverModules(options);
  if (modules === 0) throw new Error('--server-mib needs modules to divide it among');
  const source =
    (wholeNumber('server-mib', target) * 1024) / BUNDLED_PER_SOURCE_BYTE[options.density];
  return { ...options, moduleKib: Math.max(1, Math.round(source / modules)) };
}
