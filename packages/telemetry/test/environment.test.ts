import { describe, expect, it } from 'vitest';

import { consentOf, isSet } from '../src/consent.ts';
import { agentOf, ciOf, environmentProperties, packageManagerOf } from '../src/environment.ts';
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
    expect(agentOf({ AI_AGENT: 'my-agent' })).toBe('my-agent');
    expect(agentOf({})).toBeUndefined();
  });

  it('reads the package manager from its user agent', () => {
    expect(
      packageManagerOf({ npm_config_user_agent: 'pnpm/12.4.1 npm/? node/v26.1.0 linux x64' }),
    ).toStrictEqual({ name: 'pnpm', version: '12.4.1' });
    expect(packageManagerOf({})).toStrictEqual({ name: undefined, version: undefined });
  });

  it('says nothing that names the machine', () => {
    const properties = JSON.stringify(environmentProperties({ USER: 'ada', HOSTNAME: 'adas-mac' }));

    expect(properties).not.toContain('ada');
  });

  it('keeps its state where each platform keeps configuration', () => {
    expect(stateDirectory({ UPWIND_TELEMETRY_CONFIG_DIR: '/x' }, 'linux', '/home/a')).toBe('/x');
    expect(stateDirectory({ XDG_CONFIG_HOME: '/c' }, 'linux', '/home/a')).toBe('/c/upwind');
    expect(stateDirectory({}, 'linux', '/home/a')).toBe('/home/a/.config/upwind');
    expect(stateDirectory({}, 'darwin', '/Users/a')).toBe('/Users/a/Library/Preferences/upwind');
  });
});
