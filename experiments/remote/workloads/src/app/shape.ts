/** The sizes of generated application, and what each is made of. */

/** Packages of npm an application of some size installs, each at one version. */
const NEXT = { next: '16.5.3', react: '19.3.1', 'react-dom': '19.3.1' } as const;
const COMMON = { zod: '4.6.7', 'date-fns': '4.4.0', 'lucide-react': '1.96.0' } as const;
const LARGE = {
  ...COMMON,
  recharts: '3.11.3',
  'drizzle-orm': '0.45.4',
  ai: '7.1.21',
  '@ai-sdk/openai': '4.0.145',
} as const;
const VERY_LARGE = {
  ...LARGE,
  '@aws-sdk/client-s3': '3.1197.0',
  stripe: '23.4.0',
  openai: '7.82.1',
  googleapis: '191.0.0',
  workflow: '5.13.2',
} as const;
export const DEV_PACKAGES = {
  '@tailwindcss/postcss': '4.3.5',
  '@types/node': '24.19.2',
  '@types/react': '19.3.4',
  '@types/react-dom': '19.3.0',
  tailwindcss: '4.3.5',
  typescript: '6.0.3',
} as const;

export type Package = keyof typeof VERY_LARGE;

export interface Shape {
  readonly pages: number;
  readonly handlers: number;
  /** Sections of the application, each with a layout its pages share. */
  readonly areas: number;
  /** Client components every page may use, and server modules every route may. Both are layered. */
  readonly ui: number;
  readonly services: number;
  readonly uiPerPage: number;
  readonly servicesPerRoute: number;
  /** Client components and server modules of each route's own. */
  readonly ownClients: number;
  readonly ownServer: number;
  /** The median source of a module: some are a quarter of it, and some four times as much. */
  readonly moduleKib: number;
  readonly cacheComponents: boolean;
  readonly packages: Readonly<Record<string, string>>;
  readonly workflows: number;
  readonly workflowSteps: number;
}

export const SHAPES = {
  small: {
    pages: 6,
    handlers: 2,
    areas: 2,
    ui: 10,
    services: 8,
    uiPerPage: 3,
    servicesPerRoute: 2,
    ownClients: 2,
    ownServer: 2,
    moduleKib: 2,
    cacheComponents: false,
    packages: NEXT,
    workflows: 0,
    workflowSteps: 0,
  },
  medium: {
    pages: 62,
    handlers: 18,
    areas: 8,
    ui: 60,
    services: 60,
    uiPerPage: 6,
    servicesPerRoute: 4,
    ownClients: 4,
    ownServer: 3,
    moduleKib: 2,
    cacheComponents: false,
    packages: { ...NEXT, ...COMMON },
    workflows: 0,
    workflowSteps: 0,
  },
  large: {
    pages: 270,
    handlers: 80,
    areas: 20,
    ui: 200,
    services: 250,
    uiPerPage: 10,
    servicesPerRoute: 7,
    ownClients: 6,
    ownServer: 5,
    moduleKib: 2,
    cacheComponents: true,
    packages: { ...NEXT, ...LARGE },
    workflows: 0,
    workflowSteps: 0,
  },
  xlarge: {
    pages: 517,
    handlers: 190,
    areas: 36,
    ui: 450,
    services: 700,
    uiPerPage: 14,
    servicesPerRoute: 10,
    ownClients: 6,
    ownServer: 5,
    moduleKib: 2,
    cacheComponents: true,
    packages: { ...NEXT, ...VERY_LARGE },
    workflows: 42,
    workflowSteps: 74,
  },
} as const satisfies Record<string, Shape>;

export type Size = keyof typeof SHAPES;

export function isSize(value: string): value is Size {
  return Object.hasOwn(SHAPES, value);
}
