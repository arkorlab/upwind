/**
 * The source of the generated application's modules: JavaScript that runs, and that no bundler can
 * drop, fold or shorten to something else.
 *
 * Every function of a module is reached through a table by an index that comes with the request, so
 * whatever minifies the build has to keep all of them; what each computes depends on that index too.
 * The same options make the same bytes on every machine, and the modules are plain ESM: `check.ts`
 * runs them under Node.js to know what a route has to answer.
 */

/** How much syntax there is to a byte of a module. */
export const DENSITIES = ['dense', 'mixed', 'strings'] as const;
export type Density = (typeof DENSITIES)[number];

/** Numbers below 1, the same ones for the same seed (mulberry32). */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A seed of its own for each thing that is generated, whatever else the application has. */
export function seedOf(seed: number, name: string): number {
  let hash = (seed ^ 0x81_1c_9d_c5) >>> 0;
  for (const character of name) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 0x01_00_01_93) >>> 0;
  }
  return hash;
}

const LETTERS = 'etaoinshrdlucmfwypvbgkjqxz';
const NOUNS = 'order invoice ledger account region shipment catalog session policy quota'.split(
  ' ',
);
const FIELDS = 'total rank weight offset margin limit count score depth ratio'.split(' ');

/** Text that compresses about as prose does. */
export function prose(random: () => number, bytes: number): string {
  let text = '';
  while (text.length < bytes) {
    const letters = 3 + Math.floor(random() * 8);
    for (let at = 0; at < letters; at += 1) {
      text += LETTERS[Math.floor(random() ** 2 * LETTERS.length)] ?? 'e';
    }
    text += ' ';
  }
  return text.slice(0, bytes);
}

function pick<T>(random: () => number, from: readonly T[]): T {
  const picked = from[Math.floor(random() * from.length)];
  if (picked === undefined) throw new Error('nothing to pick from');
  return picked;
}

/** One function of arithmetic, branches, loops, objects and calls: about 700 bytes, all of it syntax. */
function codeFunction(name: string, random: () => number): string {
  const number = (most: number): number => 1 + Math.floor(random() * most);
  const [first, second, third] = [pick(random, FIELDS), pick(random, FIELDS), pick(random, FIELDS)];
  const noun = pick(random, NOUNS);
  const forms = [
    () => `for (let i = 0; i < (total & ${number(3)}) + 1; i += 1) {
    total = mix(total, row.tags[i % row.tags.length] + weights[(total + i) % weights.length]);
    if ((total & ${number(7)}) === 1) row.${first} += i * ${number(9)};
    else if (row.${first} > ${number(900)}) row.tags.push(total % ${number(97)});
  }`,
    () => `if (row.${first} % ${1 + number(5)} === 0) {
    const next = { from: row.tags[0], to: total % ${number(511)}, open: total > ${number(4000)} };
    total = mix(next.open ? next.from + ${number(99)} : next.to * ${number(9)}, row.${first});
  } else {
    total = mix(total - ${number(50)}, state.${second} ?? ${number(999)});
  }`,
    () => `switch (total % 4) {
    case 0: total = mix(total, ${number(99_999)}); break;
    case 1: row.${first} = (row.${first} ?? 0) + state.${third} * ${number(12)}; break;
    case 2: total = [total, row.tags.length, ${number(77)}].reduce((sum, each) => mix(sum, each), ${number(500)}); break;
    default: total = Math.max(total >>> ${number(3)}, row.tags.length + ${number(30)});
  }`,
    () => `const parts = row.tags.map((tag, at) => ({ at, tag: mix(tag, at + ${number(300)}) })).filter((part) => part.tag % ${1 + number(4)} !== 0);
  total = parts.length > ${number(2)} ? mix(parts[0].tag, parts.length) : mix(total, ${number(9999)});`,
  ];
  const body = [pick(random, forms)(), pick(random, forms)()].map((form) => `{ ${form} }`);
  return `function ${name}(state, n) {
  let total = mix(n, ${number(1_000_000)});
  const row = { kind: '${noun}', ${first}: total % ${number(997)}, tags: [state.${second} + ${number(40)}, total & ${number(255)}, ${number(9999)}] };
  ${body.join('\n  ')}
  return state.trace ? mix(row.tags.length, total) : mix(total, row.${first} + row.kind.length);
}`;
}

/** One function that reads a table of long strings: a few nodes, however long the strings are. */
function textFunction(name: string, random: () => number, bytes: number): string {
  const entries: string[] = [];
  for (let left = bytes; left > 0;) {
    const length = Math.min(left, 400 + Math.floor(random() * 1200));
    entries.push(`'${prose(random, length)}'`);
    left -= length;
  }
  return `const ${name}Text = [${entries.join(',\n')}];
function ${name}(state, n) {
  const line = ${name}Text[n % ${name}Text.length];
  return mix(line.length + state.${pick(random, FIELDS)}, line.charCodeAt(n % line.length));
}`;
}

/** The bytes of text a module of each density has for every function of code. */
const TEXT_BYTES: Readonly<Record<Density, readonly number[]>> = {
  dense: [],
  mixed: [700],
  strings: [16_384],
};

export interface ModuleRequest {
  readonly seed: number;
  /** Where it is, as the module that is written; its seed too. */
  readonly name: string;
  readonly bytes: number;
  readonly density: Density;
  /** What it imports: each a module of this kind, by the specifier it is imported with. */
  readonly imports: readonly string[];
  /** The specifier of `mix`. */
  readonly core: string;
}

/**
 * One module: its functions, the table they are reached through, and `run`, which runs one of them
 * and hands what it answered to one of the modules imported.
 */
export function moduleSource(request: ModuleRequest): string {
  const random = randomFrom(seedOf(request.seed, request.name));
  const functions: string[] = [];
  const names: string[] = [];
  let size = 0;
  const add = (source: string): void => {
    functions.push(source);
    size += source.length;
  };
  while (size < request.bytes) {
    if (request.density !== 'strings' || names.length === 0) {
      const name = `step${names.length}`;
      names.push(name);
      add(codeFunction(name, random));
    }
    for (const bytes of TEXT_BYTES[request.density]) {
      if (size >= request.bytes) break;
      const name = `text${names.length}`;
      names.push(name);
      add(textFunction(name, random, Math.min(bytes, request.bytes - size)));
    }
  }
  const imported = request.imports.map(
    (specifier, at) => `import { run as next${at} } from ${JSON.stringify(specifier)};`,
  );
  const weights = Array.from({ length: 8 }, () => Math.floor(random() * 10_000));
  return `import { mix } from ${JSON.stringify(request.core)};
${imported.join('\n')}
const weights = [${weights.join(', ')}];
${functions.join('\n')}
const steps = [${names.join(', ')}];
const nexts = [${request.imports.map((_, at) => `next${at}`).join(', ')}];
export function run(state, n) {
  const value = steps[n % steps.length](state, n);
  return nexts.length === 0 ? value : nexts[value % nexts.length](state, mix(value, n));
}
`;
}

/** The text of the prerendered pages, made as they are rendered: the same for the same page. */
export const PROSE_SOURCE = `const LETTERS = '${LETTERS}';
export function prose(seed, bytes) {
  let state = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  const next = (most) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * most);
  };
  const words = [];
  for (let size = 0; size < bytes; ) {
    let word = '';
    for (let left = 3 + next(8); left > 0; left -= 1) word += LETTERS[Math.min(next(26), next(26))];
    words.push(word);
    size += word.length + 1;
  }
  return words.join(' ');
}
`;

/** What every module computes with. */
export const CORE_SOURCE = `export function mix(a, b) {
  let mixed = Math.imul((a ^ b) >>> 0, 0x01000193) >>> 0;
  mixed ^= mixed >>> 13;
  return mixed >>> 0;
}
`;
