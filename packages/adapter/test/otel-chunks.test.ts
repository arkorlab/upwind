import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

import type { RolldownMagicString } from 'rolldown';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';

import { apiFactories, otelChunksPlugin, tracerApiModules } from '../src/otel-chunks.ts';
import { VENDORED_OTEL_API } from '../src/patches/vendored-otel.ts';

/**
 * The copies of the OpenTelemetry API `otelChunksPlugin` makes an external, held to each table
 * Turbopack has written a server chunk as: a flat one, a list of strict entries ahead of the rest
 * (16.4), and from 16.5 that list returned by a strict function written where it was, or the whole
 * chunk written in one. And to what it must not take: a copy under another id, a module under the
 * tracer's id without the key, a module under more than one id, a function in the list's place that
 * is not the one Turbopack writes.
 */

/**
 * The tracer's requires and what it takes of the module it got, verbatim from a 16.5.0 build, in a
 * factory of their own.
 */
const TRACER = [
  '10981,(a,b,c)=>{let d;try{d=a.r(57762)}catch(b){d=a.r(83611)}',
  'let{context:l,propagation:m,trace:n,SpanStatusCode:o,SpanKind:p,ROOT_CONTEXT:q}=d;',
  'b.exports={trace:n}}',
].join('');

/**
 * The application's copy of the API, an ECMAScript module, as a 16.5.0 build writes it in the
 * strict part of a chunk: abridged to the version it reads its key off and its registration.
 */
const OWN =
  'a=>{let p="1.9.1",s=p.split(".")[0],t=Symbol.for("opentelemetry.js.api."+s);a.s(["trace",0,t],57762)}';
/** Next.js's copy, a CommonJS module, as the same build writes it outside the strict part. */
const VENDORED =
  '(a,b,c)=>{(()=>{"use strict";let s="1",t=Symbol.for("opentelemetry.js.api."+s);b.exports={t}})()}';
/** A strict CommonJS module of the same chunk, verbatim: the strict part's factories take a module too. */
const STRICT_COMMONJS = '40389,(a,b,c)=>{b.exports=a.r(18622)}';
/** An external of the same chunk, verbatim, as Turbopack writes one outside the strict part. */
const AN_EXTERNAL =
  '61724,(a,b,c)=>{b.exports=a.x("next/dist/compiled/next-server/app-route-turbo.runtime.prod.js",' +
  '()=>require("next/dist/compiled/next-server/app-route-turbo.runtime.prod.js"))}';

/** The two copies the tracer requires. */
const TRACER_MODULES: ReadonlySet<number> = new Set([57_762, 83_611]);

/**
 * A chunk as a 16.5.0 build writes it: the strict modules returned by a strict function in the
 * table's first place, the others after it.
 */
function chunk16x5(strict: string): string {
  return `module.exports=[(()=>{"use strict";return[${strict}]})(),${AN_EXTERNAL},83611,${VENDORED}];`;
}

/** What `apiFactories` finds in `code`, by the text of each factory. */
function copiesIn(code: string): string[] {
  return apiFactories(code, TRACER_MODULES).map(({ start, end }) => code.slice(start, end));
}

type Factory = (context: unknown, module: { exports: unknown }, exports: unknown) => void;

/**
 * The factories a chunk's table installs, as Turbopack's runtime installs them
 * (`installCompressedModuleFactories`): the list first in it, where there is one, then ids followed
 * by the factory each of them is installed with.
 */
function installed(table: readonly unknown[], factories: Map<number, Factory>): void {
  let ids: number[] = [];
  for (const [at, element] of table.entries()) {
    if (at === 0 && Array.isArray(element)) {
      installed(element, factories);
    } else if (typeof element === 'number') {
      ids.push(element);
    } else {
      for (const id of ids) factories.set(id, element as Factory);
      ids = [];
    }
  }
}

/**
 * What a module exports once its factory is called as the runtime calls every factory
 * (`instantiateModule`): with the module's context, whose `x` answers the external it is asked
 * for, the module, and its exports.
 */
function exportsOf(factory: Factory | undefined): unknown {
  const module = { exports: {} as unknown };
  factory?.({ x: (id: string) => ({ external: id }) }, module, module.exports);
  return module.exports;
}

describe('the copies of the API in a chunk', () => {
  it('are found in the strict part of a 16.5 table, and outside it', () => {
    expect(copiesIn(chunk16x5(`57762,${OWN},${STRICT_COMMONJS}`))).toStrictEqual([OWN, VENDORED]);
  });

  it('are found in a 16.5 chunk whose every module is strict', () => {
    const code = `(()=>{"use strict";module.exports=[57762,${OWN},${STRICT_COMMONJS}];})();`;

    expect(copiesIn(code)).toStrictEqual([OWN]);
  });

  it('are found in a function the strict list is returned by without the directive', () => {
    const code = `module.exports=[(function(){return[57762,${OWN}]})(),83611,${VENDORED}];`;

    expect(copiesIn(code)).toStrictEqual([OWN, VENDORED]);
  });

  it.each([
    ['flat', `module.exports=[57762,${OWN},83611,${VENDORED}];`],
    ['with a list of strict entries ahead', `module.exports=[[57762,${OWN}],83611,${VENDORED}];`],
  ])('are found in a 16.4 table, %s', (_shape, code) => {
    expect(copiesIn(code)).toStrictEqual([OWN, VENDORED]);
  });

  it('are not a copy under an id the tracer does not require, in the strict part', () => {
    expect(copiesIn(chunk16x5(`57761,${OWN}`))).toStrictEqual([VENDORED]);
  });

  it('are not a module under the tracer id without the key, in the strict part', () => {
    const keyless = STRICT_COMMONJS.replace('40389', '57762');

    expect(copiesIn(chunk16x5(keyless))).toStrictEqual([VENDORED]);
  });

  it('are not a copy installed under more than one id, in the strict part', () => {
    expect(copiesIn(chunk16x5(`4830,57762,${OWN}`))).toStrictEqual([VENDORED]);
  });

  it.each([
    ['called with an argument', `((x)=>{"use strict";return[57762,${OWN}]})(1)`],
    ['taking a parameter', `((x)=>{"use strict";return[57762,${OWN}]})()`],
    ['async', `(async()=>{"use strict";return[57762,${OWN}]})()`],
    ['a generator', `(function*(){"use strict";return[57762,${OWN}]})()`],
    ['running a statement more', `(()=>{"use strict";f();return[57762,${OWN}]})()`],
    ['returning a call', `(()=>{"use strict";return f([57762,${OWN}])})()`],
    ['returning nothing', `(()=>{"use strict";[57762,${OWN}]})()`],
    ['with an expression body', `(()=>[57762,${OWN}])()`],
    ['not called', `(()=>{"use strict";return[57762,${OWN}]})`],
  ])('are not in a strict part written by a function %s', (_shape, part) => {
    const code = `module.exports=[${part},83611,${VENDORED}];`;

    expect(copiesIn(code)).toStrictEqual([VENDORED]);
  });

  it('are not in a strict part written anywhere but first', () => {
    const code = `module.exports=[83611,${VENDORED},(()=>{"use strict";return[57762,${OWN}]})()];`;

    expect(copiesIn(code)).toStrictEqual([VENDORED]);
  });

  it.each([
    ['running a statement more', `(()=>{"use strict";f();module.exports=[57762,${OWN}];})();`],
    ['called with an argument', `((x)=>{"use strict";module.exports=[57762,${OWN}];})(1);`],
    ['assigning something else', `(()=>{"use strict";exports.table=[57762,${OWN}];})();`],
  ])('are not in a chunk written in a function %s', (_shape, code) => {
    expect(copiesIn(code)).toStrictEqual([]);
  });
});

describe('otelChunksPlugin on a 16.5 chunk', () => {
  let dir: string;
  let chunks: string[];

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upwind-otel-chunks-'));
    const tracer = path.join(dir, 'tracer.js');
    await writeFile(tracer, `module.exports=[${TRACER}];`);
    chunks = [tracer];
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads the modules off the tracer', async () => {
    await expect(tracerApiModules(chunks)).resolves.toStrictEqual(TRACER_MODULES);
  });

  it('makes each copy an external the runtime installs and calls as it did the copy', async () => {
    const { buildStart, transform } = otelChunksPlugin(chunks);
    assert.ok(typeof buildStart === 'function' && typeof transform === 'object');
    await (buildStart as unknown as () => Promise<void>)();
    const handle = transform.handler as unknown as (
      code: string,
    ) => { code: RolldownMagicString } | null;
    const code = handle(chunk16x5(`57762,${OWN},${STRICT_COMMONJS}`))?.code.toString() ?? '';
    const chunk = { exports: [] as unknown[] };
    // eslint-disable-next-line sonarjs/code-eval -- the rewritten chunk, which requires nothing as it loads
    runInNewContext(code, { module: chunk });
    const factories = new Map<number, Factory>();
    installed(chunk.exports, factories);

    expect(code).not.toContain('opentelemetry.js.api.');
    expect([57_762, 83_611].map((id) => exportsOf(factories.get(id)))).toStrictEqual([
      { external: VENDORED_OTEL_API },
      { external: VENDORED_OTEL_API },
    ]);
  });
});
