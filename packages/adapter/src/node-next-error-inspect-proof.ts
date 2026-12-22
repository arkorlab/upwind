import path from 'node:path';

import { parseAst } from 'rolldown/parseAst';

import { AuditError } from './dependencies.ts';
import { isNode, listOf, type Node } from './lexical-scope.ts';
import type { ManifestModuleGraph } from './node-manifest-graph.ts';

const PROOF = Symbol('fixed Next error inspection namespace interop');
const SUFFIX = '/dist/server/node-environment-extensions/error-inspect.js';
const HELPER = '_interop_require_wildcard';
/**
 * The published bytes of `error-inspect.js` that hand Node's Module and process namespaces to SWC's
 * wildcard interop helper, by the release that publishes them. From 16.5.0 (vercel/next.js#93364)
 * the file asks `module.getSourceMapsSupport()`, or else `NODE_OPTIONS` and `execArgv`, whether to
 * patch error inspection; it reads nothing else of either namespace. 16.5.1 to 16.5.3 publish
 * 16.5.0's bytes. 16.4.3 to 16.4.6 import neither there and need no proof.
 */
const REVIEWED: readonly (readonly [release: string, sha256: string])[] = [
  ['16.5.0', '3f3135f682062b38d0be4066dd85f1f7734588db6bd775019222e30a097ff3e4'],
  ['16.5.1', '3f3135f682062b38d0be4066dd85f1f7734588db6bd775019222e30a097ff3e4'],
  ['16.5.2', '3f3135f682062b38d0be4066dd85f1f7734588db6bd775019222e30a097ff3e4'],
  ['16.5.3', '3f3135f682062b38d0be4066dd85f1f7734588db6bd775019222e30a097ff3e4'],
];
/** What the reviewed file hands its helper, in source order: these, once each, and nothing else. */
const NAMESPACES = ['module', 'process'] as const;
export interface NodeNextErrorInspectProof {
  readonly [PROOF]: true;
}
const proofs = new WeakMap<NodeNextErrorInspectProof, ReadonlyMap<string, string>>();
function refuse(reason: string): never {
  throw new AuditError(`Unproved fixed Next error inspection: ${reason}`);
}

function requiredBuiltin(node: unknown): string | undefined {
  if (!isNode(node) || node.type !== 'CallExpression') return undefined;
  const callee = node['callee'];
  const [specifier, ...rest] = listOf(node, 'arguments');
  if (!isNode(callee) || callee.type !== 'Identifier' || callee['name'] !== 'require')
    return undefined;
  if (rest.length > 0 || !isNode(specifier) || specifier.type !== 'Literal') return undefined;
  return typeof specifier['value'] === 'string' ? specifier['value'] : undefined;
}

interface Use {
  readonly node: Node;
  readonly parent?: Node;
  readonly key?: string;
}

function childUses(node: Node): Use[] {
  const found: Use[] = [];
  for (const [key, child] of Object.entries(node)) {
    if (key === 'parent') continue;
    const values: unknown[] = Array.isArray(child) ? child : [child];
    for (const value of values) if (isNode(value)) found.push({ node: value, parent: node, key });
  }
  return found;
}

/** Where the helper's name appears: its declarations and calls, or undefined for any other use. */
function helperUses(program: Node): { declarations: number; calls: Node[] } | undefined {
  let declarations = 0;
  const calls: Node[] = [];
  const pending: Use[] = [{ node: program }];
  for (let use = pending.pop(); use !== undefined; use = pending.pop()) {
    pending.push(...childUses(use.node));
    const { node, parent, key } = use;
    if (node.type !== 'Identifier' || node['name'] !== HELPER) continue;
    if (key === 'id' && parent?.type === 'FunctionDeclaration') declarations += 1;
    else if (key === 'callee' && parent?.type === 'CallExpression') calls.push(parent);
    else return undefined;
  }
  return { declarations, calls };
}

function handedNamespace(call: Node): string | undefined {
  const [operand, ...rest] = listOf(call, 'arguments');
  return rest.length === 0 ? requiredBuiltin(operand) : undefined;
}

/**
 * The calls of the file's one wildcard interop helper, each handed one reviewed namespace, or
 * undefined where the helper is declared again, used as a value, or handed anything else.
 */
function interopSites(program: unknown): ReadonlySet<Node> | undefined {
  const uses = isNode(program) ? helperUses(program) : undefined;
  if (uses?.declarations !== 1) return undefined;
  const calls = uses.calls.toSorted((left, right) => left.start - right.start);
  const handed = calls.map((call) => handedNamespace(call));
  return handed.length === NAMESPACES.length &&
    handed.every((specifier, index) => specifier === NAMESPACES[index])
    ? new Set(calls)
    : undefined;
}

function isReviewed(file: string, sha256: string): boolean {
  const posix = file.split(path.sep).join('/');
  if (!posix.endsWith(SUFFIX)) return false;
  const root = posix.slice(0, -SUFFIX.length);
  return (
    path.posix.basename(root) === 'next' &&
    path.posix.basename(path.posix.dirname(root)) === 'node_modules' &&
    REVIEWED.some(([, reviewed]) => reviewed === sha256)
  );
}

/**
 * The retained `error-inspect.js` of a reviewed release, by its exact published bytes and its
 * rendered interop calls. Any other bytes are left to the ordinary closure proof.
 */
export function qualifyNodeNextErrorInspect(input: {
  readonly graph: Pick<ManifestModuleGraph, 'sources' | 'retained' | 'rendered'>;
}): NodeNextErrorInspectProof | undefined {
  const codes = new Map<string, string>();
  for (const [id, own] of input.graph.sources) {
    if (!input.graph.retained.has(id) || !isReviewed(own.file, own.sha256)) continue;
    const rendered = input.graph.rendered?.get(id) ?? refuse('missing rendered source');
    if (interopSites(parseAst(rendered)) === undefined)
      refuse('changed rendered namespace interop');
    codes.set(id, rendered);
  }
  if (codes.size === 0) return undefined;
  const proof = Object.freeze<NodeNextErrorInspectProof>({ [PROOF]: true });
  proofs.set(proof, codes);
  return proof;
}

/**
 * The exact interop calls of a reviewed file, whose result the closure proof keeps tracking as the
 * namespace it was handed; never a module exemption or a loader permission.
 */
export function nodeNextErrorInspectSites(
  proof: NodeNextErrorInspectProof | undefined,
  file: string,
  code: string,
  program: unknown,
): ReadonlySet<Node> {
  if (proof === undefined) return new Set();
  const expected = (proofs.get(proof) ?? refuse('copied or missing proof')).get(file);
  if (expected === undefined) return new Set();
  if (expected !== code || JSON.stringify(program) !== JSON.stringify(parseAst(code)))
    refuse('changed original audit program');
  return interopSites(program) ?? refuse('changed rendered namespace interop');
}
