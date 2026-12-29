import { describe, expect, it } from 'vitest';

import {
  bundleBlobs,
  deploymentBundleSchema,
  type DeploymentBundle,
  NATIVE_FUNCTION_BUNDLE_VERSION,
} from '../src/bundle/index.ts';
import { PYTHON_BINDING } from '../src/paas/python.ts';
import { fixtureBundle } from './fixtures/bundle.ts';

const ARTIFACT = { sha256: 'cd'.repeat(32), byteLength: 1024, contentType: 'application/gzip' };

function withPython(
  python: Partial<NonNullable<DeploymentBundle['functions']['python']>> = {},
): DeploymentBundle {
  const base = fixtureBundle();
  return {
    ...base,
    entrypoints: [
      ...base.entrypoints,
      { id: 'python:/api/compute', kind: 'app-route', pathname: '/api/compute', runtime: 'python' },
    ],
    functions: {
      ...base.functions,
      python: {
        artifact: ARTIFACT,
        version: '3.12',
        dependencies: 'requirements.txt',
        server: '.upwind/server.py',
        entries: { '/api/compute': 'api/compute.py' },
        ...python,
      },
    },
  };
}

function issues(bundle: unknown): string[] {
  const result = deploymentBundleSchema.safeParse(bundle);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('python Functions in a bundle', () => {
  it('accepts Python routes with what answers them, and collects its artifact', () => {
    const bundle = deploymentBundleSchema.parse(withPython());

    expect(bundleBlobs(bundle).get(ARTIFACT.sha256)).toStrictEqual(ARTIFACT);
    expect(deploymentBundleSchema.parse(withPython({ dependencies: undefined }))).toBeDefined();
  });

  it('carries Python routes and functions.python together or neither', () => {
    const functions = { ...withPython().functions, python: undefined };

    expect(issues({ ...withPython(), functions })).toContain(
      'a bundle carries Python routes and `functions.python` together or neither',
    );
    expect(issues({ ...withPython(), entrypoints: fixtureBundle().entrypoints })).toContain(
      'a bundle carries Python routes and `functions.python` together or neither',
    );
  });

  it('names each Python route among the entries, and nothing else', () => {
    const message = '`functions.python.entries` names each Python route, and nothing else';

    expect(issues(withPython({ entries: {} }))).toContain(message);
    expect(
      issues(withPython({ entries: { '/api/compute': 'api/compute.py', '/api/x': 'api/x.py' } })),
    ).toContain(message);
    expect(issues(withPython({ entries: { '/api/other': 'api/compute.py' } }))).toContain(message);
  });

  it('keeps a Python route an app route of the first app Function', () => {
    const bundle = withPython();
    const [python] = bundle.entrypoints.slice(-1);
    const placed = (entry: Partial<DeploymentBundle['entrypoints'][number]>): unknown => {
      return {
        ...bundle,
        entrypoints: [...bundle.entrypoints.slice(0, -1), { ...python, ...entry }],
      };
    };

    expect(issues(placed({ kind: 'app-page' }))).toContain(
      'python:/api/compute is a Python route, which is an app route of the first app Function',
    );
    expect(issues(placed({ function: 'app-2' }))).toContain(
      'python:/api/compute is a Python route, which is an app route of the first app Function',
    );
  });

  it.each(['3.12', '3.13', '3.14', '3.15'] as const)('takes Python %s', (version) => {
    expect(issues(withPython({ version }))).toStrictEqual([]);
  });

  it('refuses what a host cannot run or install', () => {
    expect(issues(withPython({ version: '3.11' as '3.12' }))).not.toStrictEqual([]);
    expect(issues(withPython({ server: '../server.py' }))).not.toStrictEqual([]);
    expect(issues(withPython({ dependencies: '/etc/requirements.txt' }))).not.toStrictEqual([]);
    expect(
      issues(withPython({ artifact: { ...ARTIFACT, contentType: 'application/zip' } })),
    ).not.toStrictEqual([]);
    expect(
      issues(withPython({ artifact: { ...ARTIFACT, byteLength: 268_435_457 } })),
    ).not.toStrictEqual([]);
  });

  it('refuses Python Functions beside native Functions, and a class under their binding', () => {
    const native = {
      runtime: 'node-container',
      artifact: { ...ARTIFACT, sha256: 'ef'.repeat(32) },
      entrypoint: 'upwind/server.mjs',
      abi: {
        nodeVersion: '26.13.1',
        nodeAbi: '147',
        platform: 'linux',
        arch: 'x64',
        libc: 'glibc',
      },
    };
    const container = {
      ...withPython(),
      v: NATIVE_FUNCTION_BUNDLE_VERSION,
      routerReferences: 'one-pass',
      functions: { ...withPython().functions, app: native },
    };

    expect(issues(container)).toStrictEqual([
      'Python Functions cannot be used with native Functions',
    ]);

    const bundle = withPython();
    const reserved = (python: DeploymentBundle['functions']['python']): unknown => {
      // eslint-disable-next-line unicorn/no-keyword-prefix -- The public registration field.
      const counter = { name: PYTHON_BINDING, module: 'src/counter.ts', className: 'Counter' };
      return {
        ...bundle,
        v: 5,
        routerReferences: 'one-pass',
        durableObjects: [counter],
        functions: {
          ...bundle.functions,
          python,
          durableObjects: { [PYTHON_BINDING]: bundle.functions.app },
        },
        entrypoints: python === undefined ? fixtureBundle().entrypoints : bundle.entrypoints,
      };
    };

    expect(issues(reserved(undefined))).toStrictEqual([]);
    expect(issues(reserved(bundle.functions.python))).toStrictEqual([
      `Python Functions require the reserved binding ${PYTHON_BINDING}`,
    ]);
  });
});
