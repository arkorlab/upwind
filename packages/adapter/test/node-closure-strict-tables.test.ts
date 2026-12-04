import { describe, expect, it } from 'vitest';

import { dynamicNodeClosureRefusal } from '../src/node-closure-proof.ts';

const CHUNK = '/project/.next/server/chunks/native.js';
const MODULE = '/project/node_modules/example/index.js';
const SAFE = 'c=>c.id';
const TABLE_REFUSAL = 'an unproved Turbopack factory table';

/**
 * A registration as a 16.5.0 build writes it, verbatim from a server chunk with its larger
 * factories left out and the factory under test added: the strict part leads the table as a call
 * returning its own factories.
 */
function realMixedRegistration(strictFactory: string): string {
  return [
    'module.exports=[(()=>{"use strict";return[',
    '40389,(a,b,c)=>{b.exports=a.r(18622)},',
    `29921,(a,b,c)=>{b.exports=a.r(40389).vendored["react-rsc"].React},3,${strictFactory}]})(),`,
    '61724,(a,b,c)=>{b.exports=a.x("next/dist/compiled/next-server/app-route-turbo.runtime.prod.js",',
    '()=>require("next/dist/compiled/next-server/app-route-turbo.runtime.prod.js"))},',
    '45260,(a,b,c)=>{b.exports=a.r(61724)}];',
  ].join('');
}

const FORMS = [
  ['flat (16.4.4 to 16.4.6)', (factory: string) => `module.exports=[1,${factory},2,${SAFE}];`],
  [
    'nested array (16.4.3)',
    (factory: string) => `"use strict";module.exports=[[1,${factory}],2,${SAFE}];`,
  ],
  [
    'mixed strict part (16.5.0)',
    (factory: string) => `module.exports=[(()=>{"use strict";return[1,${factory}]})(),2,${SAFE}];`,
  ],
  ['real mixed strict part (16.5.0)', realMixedRegistration],
  [
    'all-strict wrapper (16.5.0)',
    (factory: string) => `(()=>{"use strict";module.exports=[1,${factory},2,${SAFE}];})();`,
  ],
  [
    'function strict part',
    (factory: string) => `module.exports=[(function(){'use strict';return[1,${factory}]})()];`,
  ],
  [
    'mixed strict part in a CommonJS wrapper',
    (factory: string) =>
      `var require_chunk=__commonJSMin(((exports,module)=>{module.exports=[(()=>{"use strict";return[1,${factory}]})(),2,${SAFE}];}));`,
  ],
  [
    'all-strict wrapper in a CommonJS wrapper',
    (factory: string) =>
      `var require_chunk=__commonJSMin(((exports,module)=>{(()=>{"use strict";module.exports=[1,${factory}];})();}));`,
  ],
] as const;

describe.each(FORMS)('a %s registration', (_name, form) => {
  it('accepts a factory that reads members of its context', () => {
    expect(dynamicNodeClosureRefusal(CHUNK, form('c=>c.r(3)'))).toBeUndefined();
  });

  it.each([
    ['external import', 'c=>c.y("external")'],
    ['context escape', 'c=>c'],
    ['context alias', 'c=>{const alias=c;alias.y("external")}'],
  ])('refuses a factory with a %s', (_title, factory) => {
    expect(dynamicNodeClosureRefusal(CHUNK, form(factory))).toBe(
      'an unproved Turbopack external import',
    );
  });
});

describe('a registration this proof cannot read in full', () => {
  it('refuses the external import a strict part returns, with nothing after it', () => {
    expect(
      dynamicNodeClosureRefusal(
        CHUNK,
        'module.exports=[(()=>{"use strict";return[1,c=>c.y("external")]})()]',
      ),
    ).toBe('an unproved Turbopack external import');
  });

  it.each([
    ['named module ID', 'module.exports=["named",c=>c.y("external")];'],
    ['factory after a factory', 'module.exports=[1,c=>c.id,c=>c.y("external")];'],
  ])('tracks the context of a factory after a %s', (_title, source) => {
    expect(dynamicNodeClosureRefusal(CHUNK, source)).toBe('an unproved Turbopack external import');
  });

  it.each([
    ['argument', `(()=>{"use strict";return[1,${SAFE}]})(0)`],
    ['parameter', `((t)=>{"use strict";return[1,${SAFE}]})()`],
    ['async callee', `(async()=>{"use strict";return[1,${SAFE}]})()`],
    ['generator callee', `(function*(){"use strict";return[1,${SAFE}]})()`],
    ['named callee', `(function part(){"use strict";return[1,${SAFE}]})()`],
    ['optional call', `(()=>{"use strict";return[1,${SAFE}]})?.()`],
    ['extra statement', `(()=>{"use strict";run();return[1,${SAFE}]})()`],
    ['missing directive', `(()=>{return[1,${SAFE}]})()`],
    ['parenthesized directive', `(()=>{("use strict");return[1,${SAFE}]})()`],
    ['expression body', `(()=>[1,${SAFE}])()`],
    ['returned binding', '(()=>{"use strict";return table})()'],
    ['other call', 'load()'],
    ['binding', 'table'],
    ['spread', '...table'],
  ])('refuses a leading strict part with %s', (_title, part) => {
    expect(dynamicNodeClosureRefusal(CHUNK, `module.exports=[${part},2,${SAFE}];`)).toBe(
      TABLE_REFUSAL,
    );
  });

  it.each([
    ['later strict part', `module.exports=[1,${SAFE},(()=>{"use strict";return[2,${SAFE}]})()];`],
    ['later array', `module.exports=[1,${SAFE},[2,${SAFE}]];`],
    [
      'strict part inside a strict part',
      `module.exports=[(()=>{"use strict";return[(()=>{"use strict";return[1,${SAFE}]})()]})()];`,
    ],
    ['array inside a strict part', `module.exports=[(()=>{"use strict";return[[1,${SAFE}]]})()];`],
    ['hole', `module.exports=[,${SAFE}];`],
    ['factory binding', 'module.exports=[1,factory];'],
    ['factory call', 'module.exports=[1,make()];'],
    ['wrapper argument', `(()=>{"use strict";module.exports=[1,${SAFE}];})(0);`],
    ['wrapper side effect', `(()=>{"use strict";run();module.exports=[1,${SAFE}];})();`],
    ['async wrapper', `(async()=>{"use strict";module.exports=[1,${SAFE}];})();`],
    ['wrapper without a directive', `(()=>{module.exports=[1,${SAFE}];})();`],
    [
      'wrapper with two registrations',
      `(()=>{"use strict";module.exports=[1,${SAFE}];module.exports=[2,${SAFE}];})();`,
    ],
  ])('refuses a %s', (_title, source) => {
    expect(dynamicNodeClosureRefusal(CHUNK, source)).toBe(TABLE_REFUSAL);
  });

  it.each([
    ['ordinary module', MODULE, `module.exports=[load(),2,${SAFE}];`],
    [
      "factory's own exports",
      CHUNK,
      'module.exports=[1,(a,b,c)=>{b.exports=[a.r(2),(()=>{run();return[]})()]}];',
    ],
  ])(
    'leaves an exports table that is no registration to the ordinary proof: %s',
    (_title, file, source) => {
      expect(dynamicNodeClosureRefusal(file, source)).toBeUndefined();
    },
  );
});
