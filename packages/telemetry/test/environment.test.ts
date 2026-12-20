import { describe, expect, it } from 'vitest';

import { consentOf, isSet } from '../src/consent.ts';
import {
  agentOf,
  ciOf,
  cpuVendorOf,
  environmentProperties,
  packageManagerOf,
  versionOf,
} from '../src/environment.ts';
import { stateDirectory } from '../src/state.ts';

describe('consentOf', () => {
  const configured = { configured: true, state: {} };

  it('is on unless something says otherwise', () => {
    expect(consentOf({ ...configured, env: {} })).toStrictEqual({ enabled: true });
  });

  it('honours DO_NOT_TRACK before anything else', () => {
    expect(
      consentOf({ configured: true, env: { DO_NOT_TRACK: '1' }, state: { enabled: true } }),
    ).toStrictEqual({ enabled: false, by: 'DO_NOT_TRACK' });
  });

  it('honours the variable, the saved choice and the flag', () => {
    expect(consentOf({ ...configured, env: { UPWIND_TELEMETRY_DISABLED: 'true' } })).toStrictEqual({
      enabled: false,
      by: 'UPWIND_TELEMETRY_DISABLED',
    });
    expect(consentOf({ configured: true, env: {}, state: { enabled: false } })).toStrictEqual({
      enabled: false,
      by: 'config',
    });
    expect(consentOf({ ...configured, env: {}, refusedByFlag: true })).toStrictEqual({
      enabled: false,
      by: 'flag',
    });
  });

  it('reports nothing from a build with no project to send to', () => {
    expect(consentOf({ configured: false, env: {}, state: {} })).toStrictEqual({
      enabled: false,
      by: 'unconfigured',
    });
  });

  it('reads a variable set to a word for no as unset', () => {
    expect(isSet('0')).toBe(false);
    expect(isSet('false')).toBe(false);
    expect(isSet('')).toBe(false);
    expect(isSet(undefined)).toBe(false);
    expect(isSet('1')).toBe(true);
    expect(isSet('yes')).toBe(true);
  });
});

describe('the environment', () => {
  it('names the CI service, or says only that it is one', () => {
    expect(ciOf({ GITHUB_ACTIONS: 'true', CI: 'true' })).toStrictEqual({
      isCi: true,
      provider: 'github-actions',
    });
    expect(ciOf({ CI: '1' })).toStrictEqual({ isCi: true, provider: undefined });
    expect(ciOf({})).toStrictEqual({ isCi: false, provider: undefined });
  });

  it('names the coding agent that ran the command', () => {
    expect(agentOf({ CLAUDECODE: '1' })).toBe('claude');
    expect(agentOf({ CURSOR_AGENT: '1' })).toBe('cursor-cli');
    expect(agentOf({ AI_AGENT: 'claude-code_2-1-348_agent' })).toBe('claude');
    expect(agentOf({ AI_AGENT: 'acme-internal-bot' })).toBe('other');
    expect(agentOf({})).toBeUndefined();
  });

  it('reads the package manager from its user agent', () => {
    expect(
      packageManagerOf({ npm_config_user_agent: 'pnpm/12.4.1 npm/? node/v26.1.0 linux x64' }),
    ).toStrictEqual({ name: 'pnpm', version: '12.4.1' });
    expect(packageManagerOf({})).toStrictEqual({ name: undefined, version: undefined });
    expect(packageManagerOf({ npm_config_user_agent: 'acme-tool/secret' })).toStrictEqual({
      name: 'other',
      version: undefined,
    });
  });

  it('reports a tool’s version as published, or only its numbers', () => {
    expect(
      packageManagerOf({
        npm_config_user_agent: 'pnpm/10.0.0-acme-private-release npm/? node/v26',
      }),
    ).toStrictEqual({ name: 'pnpm', version: '10.0.0' });
    expect(versionOf('11.0.0-rc.2')).toBe('11.0.0-rc.2');
    expect(versionOf('5.15.0-acme-custom')).toBe('5.15.0');
    expect(versionOf('6.8.0-45-generic')).toBe('6.8.0');
    expect(versionOf('acme')).toBeUndefined();
  });

  it('reports a CPU by its maker, never by the name a machine gives it', () => {
    expect(cpuVendorOf('Intel(R) Xeon(R) Processor @ 2.30GHz')).toBe('intel');
    expect(cpuVendorOf('Apple M3 Pro')).toBe('apple');
    expect(cpuVendorOf('AMD EPYC 7763 64-Core Processor')).toBe('amd');
    expect(cpuVendorOf('Acme Secret Vm Cpu')).toBe('other');
    expect(cpuVendorOf(undefined)).toBeUndefined();
  });

  it('says nothing that names the machine', () => {
    const properties = JSON.stringify(environmentProperties({ USER: 'ada', HOSTNAME: 'adas-mac' }));

    expect(properties).not.toContain('ada');
  });

  it('reports exactly the fields docs/telemetry.md lists, and no others', () => {
    // A field added here is a field to add to the documentation, and to argue for there.
    expect(
      Object.keys(environmentProperties({})).toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual(
      [
        '$os',
        '$os_version',
        'platform',
        'arch',
        'os_release',
        'runtime',
        'runtime_version',
        'node_version',
        'node_major',
        'cpu_count',
        'cpu_vendor',
        'memory_gb',
        'is_ci',
        'ci_provider',
        'is_container',
        'is_wsl',
        'is_codespaces',
        'is_tty',
        'ai_agent',
        'is_ai_agent',
        'package_manager',
        'package_manager_version',
        'via_package_script',
        'via_npx',
      ].toSorted((a, b) => a.localeCompare(b)),
    );
  });

  it('keeps its state where each platform keeps configuration', () => {
    expect(stateDirectory({ UPWIND_TELEMETRY_CONFIG_DIR: '/x' }, 'linux', '/home/a')).toBe('/x');
    expect(stateDirectory({ XDG_CONFIG_HOME: '/c' }, 'linux', '/home/a')).toBe('/c/upwind');
    expect(stateDirectory({}, 'linux', '/home/a')).toBe('/home/a/.config/upwind');
    expect(stateDirectory({}, 'darwin', '/Users/a')).toBe('/Users/a/Library/Preferences/upwind');
  });
});
