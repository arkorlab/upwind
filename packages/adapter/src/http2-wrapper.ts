import { type Plugin, RolldownMagicString } from 'rolldown';

const REACHED = '._handle._parentWrap.constructor';
const REACHED_IF_THERE = '._handle._parentWrap?.constructor';

function reachIfThere(code: string): { code: RolldownMagicString } {
  return { code: new RolldownMagicString(code).replaceAll(REACHED, REACHED_IF_THERE) };
}

/**
 * `http2-wrapper` 2, which `got` asks through from its version 12 to 15. As it is loaded it reaches
 * for a class Node.js keeps to itself, through the handle of a TLS socket it makes for that.
 * workerd's handle has no `_parentWrap`, so every module that imports `got` failed: "Cannot read
 * properties of undefined (reading 'constructor')". Only a request through an HTTP/2 proxy uses the
 * class.
 */
export function http2WrapperPlugin(): Plugin {
  return {
    name: 'arkor-http2-wrapper',
    transform: {
      filter: { code: REACHED },
      handler: reachIfThere,
    },
  };
}
