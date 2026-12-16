import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';

import type { Properties } from './properties.ts';

/**
 * What every event says about where it was sent from: the machine, the Node.js, the CI service or
 * the coding agent that ran the command, and the package manager that started it.
 *
 * Nothing here names anyone. No hostname, no username, no path, and no value of any variable except
 * the few that are themselves names of products (`TERM_PROGRAM`, a package manager's user agent).
 * What a variable *is set* is read; what it is set *to* is not, unless the list below says so.
 */

/** A CI service, by the variable it always sets, most specific first. */
const CI_PROVIDERS: readonly (readonly [string, string])[] = [
  ['GITHUB_ACTIONS', 'github-actions'],
  ['GITLAB_CI', 'gitlab'],
  ['CIRCLECI', 'circleci'],
  ['BUILDKITE', 'buildkite'],
  ['JENKINS_URL', 'jenkins'],
  ['TRAVIS', 'travis'],
  ['TF_BUILD', 'azure-pipelines'],
  ['BITBUCKET_BUILD_NUMBER', 'bitbucket'],
  ['CODEBUILD_BUILD_ID', 'aws-codebuild'],
  ['TEAMCITY_VERSION', 'teamcity'],
  ['DRONE', 'drone'],
  ['SEMAPHORE', 'semaphore'],
  ['APPVEYOR', 'appveyor'],
  ['NETLIFY', 'netlify'],
  ['VERCEL', 'vercel'],
  ['CF_PAGES', 'cloudflare-pages'],
  ['WORKERS_CI', 'cloudflare-workers-builds'],
  ['RENDER', 'render'],
  ['RAILWAY_ENVIRONMENT', 'railway'],
  ['NOW_BUILDER', 'vercel'],
  ['GOOGLE_CLOUD_BUILD', 'google-cloud-build'],
  ['HEROKU_TEST_RUN_ID', 'heroku'],
];

export interface CiService {
  readonly isCi: boolean;
  readonly provider: string | undefined;
}

export function ciOf(env: NodeJS.ProcessEnv): CiService {
  const provider = CI_PROVIDERS.find(([name]) => (env[name] ?? '') !== '')?.[1];
  const generic = (env['CI'] ?? '') !== '' && env['CI'] !== 'false' && env['CI'] !== '0';
  return { isCi: provider !== undefined || generic, provider };
}

/** Whether any of the variables is set to anything. */
function anyOf(...names: readonly string[]): (env: NodeJS.ProcessEnv) => boolean {
  return (env) => names.some((name) => (env[name] ?? '') !== '');
}

/** Each agent, by what it sets, in the order they are asked: the first that matches is the agent. */
const AGENTS: readonly (readonly [(env: NodeJS.ProcessEnv) => boolean, string])[] = [
  [anyOf('CURSOR_TRACE_ID'), 'cursor'],
  [
    (env) => anyOf('CURSOR_AGENT')(env) || env['CURSOR_EXTENSION_HOST_ROLE'] === 'agent-exec',
    'cursor-cli',
  ],
  [anyOf('GEMINI_CLI'), 'gemini'],
  [anyOf('CODEX_SANDBOX', 'CODEX_CI', 'CODEX_THREAD_ID'), 'codex'],
  [anyOf('ANTIGRAVITY_AGENT'), 'antigravity'],
  [anyOf('AUGMENT_AGENT'), 'augment-cli'],
  [anyOf('OPENCODE_CLIENT'), 'opencode'],
  [
    (env) => anyOf('CLAUDECODE', 'CLAUDE_CODE')(env) && anyOf('CLAUDE_CODE_IS_COWORK')(env),
    'cowork',
  ],
  [anyOf('CLAUDECODE', 'CLAUDE_CODE'), 'claude'],
  [anyOf('REPL_ID'), 'replit'],
  [anyOf('COPILOT_MODEL', 'COPILOT_ALLOW_ALL', 'COPILOT_GITHUB_TOKEN'), 'github-copilot'],
];

/**
 * The coding agent that ran the command, by the variables each sets for the commands it runs —
 * the same rules Next.js's own telemetry reads (`next/dist/telemetry/agent-name`), so the two can be
 * compared. `AI_AGENT` is the convention an agent can use to name itself.
 */
export function agentOf(env: NodeJS.ProcessEnv): string | undefined {
  const named = env['AI_AGENT']?.trim();
  if (named !== undefined && named !== '') {
    return named === 'github-copilot-cli' ? 'github-copilot' : named;
  }
  return AGENTS.find(([says]) => says(env))?.[1];
}

/** `pnpm/12.4.1 npm/? node/v26.1.0 linux x64` — which manager started this, and its version. */
export function packageManagerOf(env: NodeJS.ProcessEnv): {
  readonly name: string | undefined;
  readonly version: string | undefined;
} {
  const agent = env['npm_config_user_agent'];
  if (agent === undefined || agent === '') {
    return { name: undefined, version: undefined };
  }
  const [first = ''] = agent.split(' ', 1);
  const [name, version] = first.split('/', 2);
  return { name: name === '' ? undefined : name, version };
}

/** PostHog's own names for an operating system, so its built-in breakdowns read them. */
function osName(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return 'Mac OS X';
  if (platform === 'win32') return 'Windows';
  if (platform === 'linux') return 'Linux';
  return platform;
}

/** Whether this runs inside a container: Docker's marker file, Podman's, or a cgroup that says so. */
function inContainer(platform: NodeJS.Platform): boolean {
  if (platform !== 'linux') {
    return false;
  }
  if (existsSync('/.dockerenv') || existsSync('/run/.containerenv')) {
    return true;
  }
  try {
    const cgroup = readFileSync('/proc/self/cgroup', 'utf8');
    return /docker|kubepods|containerd|lxc/u.test(cgroup);
  } catch {
    return false;
  }
}

function runtimeOf(): { readonly name: string; readonly version: string } {
  const versions = process.versions as NodeJS.ProcessVersions & {
    readonly bun?: string;
    readonly deno?: string;
    readonly webcontainer?: string;
  };
  if (versions.bun !== undefined) return { name: 'bun', version: versions.bun };
  if (versions.deno !== undefined) return { name: 'deno', version: versions.deno };
  if (versions.webcontainer !== undefined) {
    return { name: 'webcontainer', version: versions.webcontainer };
  }
  return { name: 'node', version: versions.node };
}

function intlSettings(): {
  readonly locale: string | undefined;
  readonly timeZone: string | undefined;
} {
  try {
    const { locale, timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    return { locale, timeZone };
  } catch {
    return { locale: undefined, timeZone: undefined };
  }
}

const BYTES_PER_GIB = 1_073_741_824;

/** Every event's description of where it was sent from. */
export function environmentProperties(env: NodeJS.ProcessEnv): Properties {
  const platform = process.platform;
  const runtime = runtimeOf();
  const ci = ciOf(env);
  const manager = packageManagerOf(env);
  const intl = intlSettings();
  const release = os.release();
  const [cpu] = os.cpus();
  return {
    $os: osName(platform),
    $os_version: release,
    platform,
    arch: process.arch,
    os_release: release,
    os_type: os.type(),
    runtime: runtime.name,
    runtime_version: runtime.version,
    node_version: process.versions.node,
    node_major: Number(process.versions.node.split('.', 1)[0]),
    cpu_count: os.availableParallelism(),
    cpu_model: cpu?.model.trim(),
    memory_gb: Math.round(os.totalmem() / BYTES_PER_GIB),
    is_ci: ci.isCi,
    ci_provider: ci.provider,
    is_container: inContainer(platform),
    is_wsl: platform === 'linux' && release.toLowerCase().includes('microsoft'),
    is_codespaces: (env['CODESPACES'] ?? '') !== '',
    is_tty: process.stdout.isTTY,
    is_stdin_tty: process.stdin.isTTY,
    ai_agent: agentOf(env),
    is_ai_agent: agentOf(env) !== undefined,
    terminal: env['TERM_PROGRAM'],
    locale: intl.locale,
    timezone: intl.timeZone,
    package_manager: manager.name,
    package_manager_version: manager.version,
    // Run as a package script (`pnpm dev`), and which: the script's name, which is the project's
    // word for the command and nothing else about it.
    package_script: env['npm_lifecycle_event'],
    via_npx: env['npm_command'] === 'exec',
  };
}
