/**
 * The source of the generated application's modules: typed server modules and client components of
 * the kind applications are made of, which import one another in layers and use what they import.
 *
 * They are not padding. A module's functions are reached through a table by an index that comes from
 * data, so nothing can be dropped, and a change to one is a change to what a page may show.
 */
import { pick, randomFrom, seedOf } from '../random.ts';
import type { Package } from './shape.ts';

const KIB = 1024;
const NOUNS = ['order', 'invoice', 'ledger', 'account', 'region', 'shipment', 'catalog', 'session'];
const FIELDS = ['total', 'rank', 'weight', 'margin', 'score'] as const;
const VERBS = ['Review', 'Assign', 'Approve', 'Archive', 'Export', 'Compare', 'Schedule', 'Merge'];
const COLORS = ['slate', 'sky', 'emerald', 'amber', 'rose', 'violet'];

export function numbered(prefix: string, at: number): string {
  return `${prefix}${String(at).padStart(4, '0')}`;
}

/** From a quarter of the median to four times it, as the files of an application vary. */
export function sizeOf(random: () => number, medianKib: number): number {
  return Math.round(medianKib * KIB * 4 ** (random() + random() - 1));
}

/** What the server modules share: written once, imported by all of them. */
export const RECORD_SOURCE = `export interface Row {
  id: number;
  kind: string;
  total: number;
  rank: number;
  weight: number;
  margin: number;
  score: number;
  tags: number[];
}

export function mix(a: number, b: number): number {
  const mixed = Math.imul((a ^ b) >>> 0, 0x01000193) >>> 0;
  return (mixed ^ (mixed >>> 13)) >>> 0;
}

export function rowOf(id: number, kind: string): Row {
  const total = mix(id, kind.length);
  return {
    id,
    kind,
    total: total % 10_000,
    rank: total % 97,
    weight: total % 13,
    margin: total % 31,
    score: total % 101,
    tags: [total % 7, total % 11, total % 17],
  };
}
`;

function serverFunction(name: string, random: () => number): string {
  const number = (most: number): number => 1 + Math.floor(random() * most);
  const [first, second] = [pick(random, FIELDS), pick(random, FIELDS)];
  const noun = pick(random, NOUNS);
  const forms = [
    () => `const parts = row.tags
    .map((tag, at) => ({ at, tag: mix(tag, at + ${number(300)}) }))
    .filter((part) => part.tag % ${1 + number(4)} !== 0);
  total = parts.length > 1 ? mix(parts[0]?.tag ?? ${number(99)}, parts.length) : mix(total, ${number(9999)});`,
    () => `switch (total % 4) {
    case 0:
      total = mix(total, row.${first});
      break;
    case 1:
      row.${first} += row.${second} * ${number(12)};
      break;
    case 2:
      total = [total, row.tags.length, ${number(77)}].reduce((sum, each) => mix(sum, each), ${number(500)});
      break;
    default:
      total = Math.max(total >>> ${number(3)}, row.tags.length + ${number(30)});
  }`,
    () => `for (const [at, tag] of row.tags.entries()) {
    if (tag % ${1 + number(5)} === 0) row.${second} += at * ${number(9)};
    else total = mix(total, tag + ${number(900)});
  }`,
    () => `const summary = {
    label: \`${noun} \${row.id} of \${row.kind}\`,
    open: row.${first} > ${number(4000)},
    next: row.${second} % ${1 + number(50)},
  };
  total = mix(summary.open ? summary.next : summary.label.length, row.${first});`,
  ];
  return `export function ${name}(source: Row): number {
  const row = { ...source, kind: '${noun}', tags: [...source.tags, ${number(255)}] };
  let total = mix(row.${first}, ${number(1_000_000)});
  ${pick(random, forms)()}
  ${pick(random, forms.slice(1))().replaceAll('summary', 'outcome')}
  return mix(total, row.${second} + row.kind.length);
}`;
}

/**
 * How a server module uses each package: through the client an application would build at module
 * scope or on first use. Keys are placeholders, and nothing here makes a request.
 */
const INTEGRATIONS: Partial<Record<Package, readonly string[]>> = {
  zod: [
    `import { z } from 'zod';`,
    `const schema = z.object({ id: z.number().int(), kind: z.string().min(1), tags: z.array(z.number()) });
function checked(row: Row): number {
  return schema.safeParse(row).success ? 1 : 0;
}`,
  ],
  'date-fns': [
    `import { addDays, differenceInCalendarDays, formatISO } from 'date-fns';`,
    `function checked(row: Row): number {
  const from = new Date(Date.UTC(2026, row.rank % 12, 1));
  return differenceInCalendarDays(addDays(from, row.weight), from) + formatISO(from).length;
}`,
  ],
  'drizzle-orm': [
    `import { eq } from 'drizzle-orm';
import { integer, pgTable, QueryBuilder, text } from 'drizzle-orm/pg-core';`,
    `const table = pgTable('rows', { id: integer('id').primaryKey(), kind: text('kind') });
function checked(row: Row): number {
  return new QueryBuilder().select().from(table).where(eq(table.id, row.id)).toSQL().sql.length;
}`,
  ],
  ai: [
    `import { jsonSchema, tool } from 'ai';`,
    `const lookup = tool({
  description: 'Looks a row up',
  inputSchema: jsonSchema<{ id: number }>({ type: 'object', properties: { id: { type: 'number' } } }),
  execute: ({ id }) => Promise.resolve({ id }),
});
function checked(row: Row): number {
  return (lookup.description?.length ?? 0) + row.id;
}`,
  ],
  '@ai-sdk/openai': [
    `import { createOpenAI } from '@ai-sdk/openai';`,
    `const provider = createOpenAI({ apiKey: 'not-a-key' });
function checked(row: Row): number {
  return provider.chat('synthetic').modelId.length + row.rank;
}`,
  ],
  '@aws-sdk/client-s3': [
    `import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';`,
    `const client = new S3Client({ region: 'local', credentials: { accessKeyId: 'none', secretAccessKey: 'none' } });
function checked(row: Row): number {
  const command = new GetObjectCommand({ Bucket: 'synthetic', Key: String(row.id) });
  return (command.input.Key ?? '').length + (typeof client.send === 'function' ? 1 : 0);
}`,
  ],
  stripe: [
    `import Stripe from 'stripe';`,
    `const stripe = new Stripe('not-a-key');
function checked(row: Row): number {
  return typeof stripe.invoices.list === 'function' ? row.rank : 0;
}`,
  ],
  openai: [
    `import OpenAI from 'openai';`,
    `const openai = new OpenAI({ apiKey: 'not-a-key' });
function checked(row: Row): number {
  return openai.baseURL.length + row.rank;
}`,
  ],
  googleapis: [
    `import { google } from 'googleapis';`,
    `const calendar = google.calendar({ version: 'v3', auth: 'not-a-key' });
function checked(row: Row): number {
  return typeof calendar.events.list === 'function' ? row.rank : 0;
}`,
  ],
};

/** The packages a service may be built on, and how likely each is: a few services use a large one. */
const LIKELIHOOD: readonly (readonly [Package, number])[] = [
  ['zod', 0.25],
  ['date-fns', 0.15],
  ['drizzle-orm', 0.2],
  ['ai', 0.06],
  ['@ai-sdk/openai', 0.03],
  ['@aws-sdk/client-s3', 0.02],
  ['stripe', 0.02],
  ['openai', 0.02],
  ['googleapis', 0.004],
];

/** The package a service uses, if any. Every package of the application is used by one at least. */
export function packageFor(at: number, seed: number, installed: readonly string[]): Package | null {
  const usable = LIKELIHOOD.filter(([name]) => installed.includes(name));
  const certain = usable[at];
  if (certain !== undefined) return certain[0];
  let left = randomFrom(seedOf(seed, `package of ${at}`))();
  for (const [name, likelihood] of usable) {
    left -= likelihood;
    if (left < 0) return name;
  }
  return null;
}

export interface ServerModule {
  readonly seed: number;
  readonly name: string;
  readonly bytes: number;
  /** Specifiers of other server modules, each of which this calls for some rows. */
  readonly imports: readonly string[];
  readonly package: Package | null;
}

export function serverModule({ seed, name, bytes, imports, ...request }: ServerModule): string {
  const random = randomFrom(seedOf(seed, name));
  const functions: string[] = [];
  let size = 0;
  while (size < bytes) {
    const source = serverFunction(`step${functions.length}`, random);
    functions.push(source);
    size += source.length;
  }
  const [integration, use] = (request.package && INTEGRATIONS[request.package]) ?? ['', ''];
  return `import { mix, type Row } from '@/lib/record';
${integration}
${imports.map((from, at) => `import { run as next${at} } from '${from}';`).join('\n')}

${use}

${functions.join('\n\n')}

const steps = [${functions.map((_, at) => `step${at}`).join(', ')}];
const nexts: ((row: Row) => number)[] = [${imports.map((_, at) => `next${at}`).join(', ')}];

export function run(row: Row): number {
  const value = steps[row.total % steps.length]?.(row) ?? 0;
  const next = nexts[value % Math.max(1, nexts.length)];
  return mix(value, (next?.({ ...row, total: value }) ?? 0)${use === '' ? '' : ' + checked(row)'});
}
`;
}

export interface ClientModule {
  readonly seed: number;
  readonly name: string;
  readonly bytes: number;
  readonly imports: readonly string[];
  readonly installed: readonly string[];
}

/** Every icon named here is one `lucide-react` has. */
const ICONS = ['Archive', 'Bell', 'Calendar', 'Check', 'Download', 'Folder', 'Mail', 'Search'];

/** A client component: parts with state, handlers and Tailwind classes, over the ones it imports. */
export function clientModule({ seed, name, bytes, imports, installed }: ClientModule): string {
  const random = randomFrom(seedOf(seed, name));
  const number = (most: number): number => 1 + Math.floor(random() * most);
  const icon = installed.includes('lucide-react') && random() < 0.6 ? pick(random, ICONS) : null;
  // Recharts reads `Math.random()` as it renders: with Cache Components, that has to be in Suspense.
  const chart = installed.includes('recharts') && random() < 0.06;
  const parts: string[] = [];
  let size = 0;
  while (size < bytes) {
    const color = pick(random, COLORS);
    const part = `function Part${parts.length}({ value }: { value: number }) {
  const [open, setOpen] = useState(value % ${1 + number(5)} === 0);
  const items = useMemo(
    () => Array.from({ length: (value % ${number(4)}) + 1 }, (_, id) => ({ id, amount: value + id * ${number(90)} })),
    [value],
  );
  return (
    <section className="flex flex-wrap items-center gap-${number(8)} rounded-lg border border-${color}-${number(8)}00 p-${number(6)}">
      <button
        type="button"
        className="rounded bg-${color}-${number(9)}00 px-${number(8)} py-${number(4)} text-${pick(random, ['xs', 'sm', 'base'])} hover:bg-${color}-${number(9)}00"
        onClick={() => { setOpen(!open); }}
      >
        ${pick(random, VERBS)} ${pick(random, NOUNS)}
      </button>
      {open ? (
        <ul className="grid gap-${number(6)}">
          {items.map((item) => <li key={item.id} className="text-${color}-${number(9)}00">{item.amount % ${number(5000)}}</li>)}
        </ul>
      ) : <span className="opacity-${number(9)}0">${pick(random, NOUNS)} ${number(900)}</span>}
    </section>
  );
}`;
    parts.push(part);
    size += part.length;
  }
  return `'use client';

import { ${chart ? 'Suspense, ' : ''}useMemo, useState } from 'react';
${icon === null ? '' : `import { ${icon} } from 'lucide-react';\n`}${chart ? "import { Line, LineChart } from 'recharts';\n" : ''}${imports.map((from, at) => `import { View as View${at} } from '${from}';`).join('\n')}

${parts.join('\n\n')}

const parts = [${parts.map((_, at) => `Part${at}`).join(', ')}];

export function View({ value }: { value: number }) {
  const Part = parts[value % parts.length] ?? Part0;
  return (
    <div className="space-y-${number(6)}">
      ${icon === null ? '' : `<${icon} aria-hidden size={${10 + number(12)}} />`}
      ${chart ? `<Suspense fallback={null}><LineChart width={240} height={80} data={[{ y: value % 9 }, { y: value % 5 }]}><Line dataKey="y" isAnimationActive={false} /></LineChart></Suspense>` : ''}
      <Part value={value} />
      ${imports.map((_, at) => `{value % ${imports.length} === ${at} ? <View${at} value={value >>> 1} /> : null}`).join('\n      ')}
    </div>
  );
}
`;
}
