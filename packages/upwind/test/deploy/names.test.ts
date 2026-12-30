import { createId } from '@stayingupwind/core/util';
import { describe, expect, it } from 'vitest';

import {
  appRuntimeOf,
  deploymentLabel,
  deploymentOfLabel,
  deploymentOfScript,
  functionScriptName,
  functionScripts,
  isWorkflowScript,
  projectNameFromPackage,
  projectNames,
  workflowScriptName,
} from '../../src/deploy/names.ts';
import { refuseMissingGoProxy, refuseMissingWorkflow } from '../../src/deploy/rollback-bundles.ts';
import { bundleOf } from './bundle.ts';

const FUNCTION = {
  mainModule: 'index.mjs',
  modules: [],
  compatibilityDate: '2026-09-15',
  compatibilityFlags: [],
};

describe("a project's name", () => {
  it('is made from its package name', () => {
    expect(projectNameFromPackage('my-app')).toBe('my-app');
    expect(projectNameFromPackage('@acme/Shop_Front')).toBe('shop-front');
    expect(projectNameFromPackage('2024-site')).toBe('site');
    expect(projectNameFromPackage('a-very-long-package-name-that-goes-on')).toBe(
      'a-very-long-package-name',
    );
  });

  it('is nothing where the package name cannot be made into one', () => {
    expect(projectNameFromPackage(undefined)).toBeUndefined();
    expect(projectNameFromPackage('@acme/9')).toBeUndefined();
    expect(projectNameFromPackage('x')).toBeUndefined();
  });

  it('names everything the project keeps', () => {
    expect(projectNames('shop')).toStrictEqual({
      project: 'shop',
      edge: 'shop-edge',
      cache: 'shop-cache',
      cacheRead: 'shop-cache-read',
      prefetch: 'shop-prefetch',
      agent: 'shop-agent',
      workflow: 'shop-workflow',
      workflowDispatch: 'shop-workflow-dispatch',
      staticSite: 'shop-static',
      edgeStateTitle: 'upwind:shop:edge-state',
      cacheStateTitle: 'upwind:shop:cache-state',
      artifactsBucket: 'shop-artifacts',
    });
    expect(() => projectNames('Shop')).toThrow(/not a project name/u);
  });
});

describe("a deployment's Workers", () => {
  const deploymentId = createId('dpl');

  it('are named by a label that turns back into the deployment', () => {
    const label = deploymentLabel(deploymentId);

    expect(label).toMatch(/^[a-z2-7]{25}$/u);
    expect(deploymentOfLabel(label)).toBe(deploymentId);
    expect(() => deploymentLabel('run_abc')).toThrow(/not a deployment id/u);
  });

  it('fit in a DNS label for the most Functions a build has', () => {
    const name = functionScriptName('a'.repeat(24), deploymentId, 'app-32');

    expect(name.length).toBeLessThanOrEqual(63);
  });

  it('are known for their deployment by name alone', () => {
    const scriptName = functionScriptName('shop', deploymentId, 'app-2');

    expect(deploymentOfScript('shop', scriptName)).toBe(deploymentId);
    expect(deploymentOfScript('shop', 'shop-edge')).toBeUndefined();
    expect(deploymentOfScript('other', scriptName)).toBeUndefined();
  });

  it('are every Function of the build, the first first and the middleware last', () => {
    const bundle = {
      deploymentId,
      functions: {
        app: FUNCTION,
        split: { 'app-10': FUNCTION, 'app-2': FUNCTION },
        middleware: FUNCTION,
      },
    };
    const label = deploymentLabel(deploymentId);

    expect(functionScripts('shop', bundle)).toStrictEqual([
      { name: 'app', scriptName: `shop-${label}-app` },
      { name: 'app-2', scriptName: `shop-${label}-app-2` },
      { name: 'app-10', scriptName: `shop-${label}-app-10` },
      { name: 'middleware', scriptName: `shop-${label}-mw` },
    ]);
    expect(appRuntimeOf('shop', bundle)).toStrictEqual({
      deploymentId,
      scriptName: `shop-${label}-app`,
      middlewareScriptName: `shop-${label}-mw`,
      functions: { 'app-2': `shop-${label}-app-2`, 'app-10': `shop-${label}-app-10` },
    });
  });

  it('keeps the private Go guest with its deployment without making it a route owner', () => {
    const bundle = {
      deploymentId,
      functions: { app: FUNCTION, middleware: FUNCTION, goProxy: FUNCTION },
    };
    const runtime = appRuntimeOf('shop', bundle);
    const guest = `shop-${deploymentLabel(deploymentId)}-go-proxy`;

    expect(Object.values(runtime)).not.toContain(guest);
    expect(runtime.functions).toBeUndefined();
    expect(deploymentOfScript('shop', guest)).toBe(deploymentId);
    expect(functionScripts('shop', bundle)).toContainEqual({ name: 'goProxy', scriptName: guest });

    const kept = bundleOf(FUNCTION, bundle);

    expect(() => {
      refuseMissingGoProxy(kept, 'shop', [guest]);
    }).not.toThrow();
    expect(() => {
      refuseMissingGoProxy(kept, 'shop', [runtime.scriptName]);
    }).toThrow(/Go Proxy guest/u);
  });

  it('keeps the workflow Function with its deployment, for no request to be routed to', () => {
    const bundle = { deploymentId, functions: { app: FUNCTION, workflow: FUNCTION } };
    const workflow = `shop-${deploymentLabel(deploymentId)}-wf`;
    const app = `shop-${deploymentLabel(deploymentId)}-app`;

    expect(functionScripts('shop', bundle)).toStrictEqual([
      { name: 'app', scriptName: app },
      { name: 'workflow', scriptName: workflow },
    ]);
    expect(appRuntimeOf('shop', bundle)).toStrictEqual({ deploymentId, scriptName: app });
    expect(workflowScriptName('shop', deploymentId)).toBe(workflow);
    expect(deploymentOfScript('shop', workflow)).toBe(deploymentId);
    expect(
      [workflow, app, 'shop-workflow', 'shop-workflow-dispatch'].map((name) =>
        isWorkflowScript('shop', name),
      ),
    ).toStrictEqual([true, false, false, false]);
    expect(deploymentOfScript('shop', 'shop-workflow')).toBeUndefined();
    expect(deploymentOfScript('shop', 'shop-workflow-dispatch')).toBeUndefined();
  });

  it('are not gone back to without what their workflows run on', () => {
    const names = projectNames('shop');
    const workflow = workflowScriptName('shop', deploymentId);
    const kept = bundleOf(FUNCTION, {
      deploymentId,
      functions: { app: FUNCTION, workflow: FUNCTION },
    });
    const refused = (scripts: readonly string[], bundle = kept) => {
      return () => {
        refuseMissingWorkflow(bundle, names, scripts);
      };
    };

    expect(refused([workflow, names.workflow])).not.toThrow();
    expect(refused([names.workflow])).toThrow(`its workflows run on ${workflow}, no longer`);
    expect(refused([])).toThrow(`${workflow} and shop-workflow, no longer on the account`);
    expect(refused([], bundleOf(FUNCTION, { deploymentId }))).not.toThrow();
  });

  it('are one app Function where the build did not split', () => {
    expect(appRuntimeOf('shop', { deploymentId, functions: { app: FUNCTION } })).toStrictEqual({
      deploymentId,
      scriptName: `shop-${deploymentLabel(deploymentId)}-app`,
    });
  });
});
