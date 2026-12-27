import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';

import { isVersion } from './project.ts';
import type { Properties } from './properties.ts';

/**
 * What every event says about where it was sent from: the machine in the terms Next.js's own
 * telemetry uses (operating system and release, architecture, CPUs and memory, container, WSL, CI),
 * the Node.js, the coding agent that ran the command, and the package manager that started it.
 *
 * Nothing here names anyone, and nothing here is free text: no hostname, username, path, locale or
 * time zone, and no value of any variable except where the value is matched against a list of
 * products and reported as one of them, or as `other`.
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

/** The agents `AI_AGENT` is matched against, longest name first so `cursor-cli` is not `cursor`. */
const AGENT_NAMES: readonly string[] = [
  'github-copilot',
  'augment-cli',
  'antigravity',
  'cursor-cli',
  'opencode',
  'cowork',
  'claude',
  'cursor',
  'gemini',
  'replit',
  'codex',
  'devin',
  'v0',
];

/**
 * The coding agent that ran the command, by the variables each sets for the commands it runs —
 * the same rules Next.js's own telemetry reads (`next/dist/telemetry/agent-name`), so the two can be
 * compared. `AI_AGENT` is the convention an agent can use to name itself, and it is free text: it is
 * reported as the known agent it names, or as `other`.
 */
export function agentOf(env: NodeJS.ProcessEnv): string | undefined {
  const named = env['AI_AGENT']?.trim().toLowerCase();
  if (named !== undefined && named !== '') {
    return AGENT_NAMES.find((name) => named.includes(name)) ?? 'other';
  }
  return AGENTS.find(([says]) => says(env))?.[1];
}

const PACKAGE_MANAGERS: ReadonlySet<string> = new Set(['bun', 'deno', 'npm', 'pnpm', 'yarn']);
/** The leading `major.minor.patch` of a version, or of a release string that starts with one. */
const NUMERIC_CORE = /^\d{1,9}(?:\.\d{1,9}){0,3}/u;

/**
 * A version a tool reports about itself, as one public releases publish (`isVersion`), or else only
 * its numbers: `10.0.0-acme-private-release` is `10.0.0`, and a build someone named keeps its name.
 */
export function versionOf(text: string): string | undefined {
  if (isVersion(text)) {
    return text;
  }
  return NUMERIC_CORE.exec(text)?.[0];
}

/** The makers a CPU's model name is reported by; the name itself is whatever a machine says. */
const CPU_VENDORS: readonly (readonly [string, string])[] = [
  ['apple', 'apple'],
  ['intel', 'intel'],
  ['amd', 'amd'],
  ['ampere', 'ampere'],
  ['graviton', 'aws-graviton'],
  ['qualcomm', 'qualcomm'],
  ['snapdragon', 'qualcomm'],
  ['arm', 'arm'],
];

export function cpuVendorOf(model: string | undefined): string | undefined {
  if (model === undefined || model.trim() === '') {
    return undefined;
  }
  const lower = model.toLowerCase();
  return CPU_VENDORS.find(([word]) => lower.includes(word))?.[1] ?? 'other';
}

/**
 * `pnpm/12.4.1 npm/? node/v26.1.0 linux x64` — which manager started this, and its version: one of
 * the managers there are, or `other`, and a version only where it reads as one.
 */
export function packageManagerOf(env: NodeJS.ProcessEnv): {
  readonly name: string | undefined;
  readonly version: string | undefined;
} {
  const agent = env['npm_config_user_agent'];
  if (agent === undefined || agent === '') {
    return { name: undefined, version: undefined };
  }
  const [first = ''] = agent.split(' ', 1);
  const [name = '', version = ''] = first.split('/', 2);
  if (!PACKAGE_MANAGERS.has(name)) {
    return { name: 'other', version: undefined };
  }
  return { name, version: versionOf(version) };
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

const BYTES_PER_GIB = 1_073_741_824;

/** Every event's description of where it was sent from. */
export function environmentProperties(env: NodeJS.ProcessEnv): Properties {
  const platform = process.platform;
  const runtime = runtimeOf();
  const ci = ciOf(env);
  const manager = packageManagerOf(env);
  // A kernel's release can carry a name its builder chose (`5.15.0-acme-custom`): its numbers only.
  const fullRelease = os.release();
  const release = versionOf(fullRelease);
  const [cpu] = os.cpus();
  return {
    $os: osName(platform),
    $os_version: release,
    platform,
    arch: process.arch,
    os_release: release,
    runtime: runtime.name,
    runtime_version: runtime.version,
    node_version: process.versions.node,
    node_major: Number(process.versions.node.split('.', 1)[0]),
    cpu_count: os.availableParallelism(),
    // The maker, not the model string: a virtual machine's CPU can be given any name at all.
    cpu_vendor: cpuVendorOf(cpu?.model),
    memory_gb: Math.round(os.totalmem() / BYTES_PER_GIB),
    is_ci: ci.isCi,
    ci_provider: ci.provider,
    is_container: inContainer(platform),
    is_wsl: platform === 'linux' && fullRelease.toLowerCase().includes('microsoft'),
    is_codespaces: (env['CODESPACES'] ?? '') !== '',
    // Typed at a terminal, or run by a script, a CI job or an agent.
    is_tty: process.stdout.isTTY,
    ai_agent: agentOf(env),
    is_ai_agent: agentOf(env) !== undefined,
    package_manager: manager.name,
    package_manager_version: manager.version,
    // Run from a package script (`pnpm dev`), or by a package runner (`npx`, `npm create`).
    via_package_script: (env['npm_lifecycle_event'] ?? '') !== '',
    via_npx: env['npm_command'] === 'exec',
  };
}
