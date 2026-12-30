import { scriptCommands, WEBPACK_FLAG } from './webpack.ts';

/** A literal project path and the one bundler flag the CLI accepts. Never run the script. */
function simpleBuild(script: string): { directory?: string } | undefined {
  const [words, more] = scriptCommands(script);
  if (
    more !== undefined ||
    words?.[1] !== 'build' ||
    !/^(?:next|upwind)[\t ]+build\b/u.test(script.trim())
  ) {
    return undefined;
  }
  const args = words.slice(2).filter((word) => word !== WEBPACK_FLAG);
  if (args.length === 0) return {};
  const [directory] = args;
  if (directory === undefined || args.length !== 1 || directory.startsWith('-')) return undefined;
  return /^[\p{L}\p{M}\p{N}_./@+ &<>()#,;='-]+$/u.test(directory) ? { directory } : undefined;
}

/** The directory the build script builds, where it names one: `site`, of `next build site`. */
export function buildDirectory(script: string): string | undefined {
  return simpleBuild(script)?.directory;
}

/** A build script is never run as a shell command by try, even when it starts with upwind. */
function buildScript(script: string): { readonly script: string } | { readonly manual: string } {
  const trimmed = script.trim();
  if (simpleBuild(trimmed) !== undefined) {
    return { script: trimmed.startsWith('next') ? trimmed.replace(/^next/u, 'upwind') : script };
  }
  const flag = /^next\s+build\s+(-\S+)/u.exec(trimmed)?.[1];
  if (flag !== undefined) {
    return {
      manual: `the build script passes \`${flag}\` to \`next build\`, which \`upwind build\` does not take: change \`${trimmed}\` yourself (\`upwind build --help\` lists what it takes)`,
    };
  }
  return {
    manual: `the build script is \`${trimmed}\` and was left unchanged. The checks run \`upwind build\` directly for Workers. Check the script’s target, directory and extra commands separately`,
  };
}

/** A script as `upwind` would run it, or why it cannot be rewritten safely. */
export function rewriteScript(
  kind: 'build' | 'dev',
  script: string,
): { readonly script: string } | { readonly manual: string } {
  const trimmed = script.trim();
  if (kind === 'build') {
    return buildScript(script);
  }
  if (/^upwind\s+dev\b/u.test(trimmed)) {
    return { script };
  }
  const tokens = trimmed.split(/\s+/u);
  if (tokens[0] !== 'next' || tokens[1] !== kind) {
    return {
      manual: `the ${kind} script is \`${trimmed}\`, which runs more than \`next ${kind}\`: put \`upwind ${kind}\` where it runs \`next ${kind}\` yourself`,
    };
  }
  const rest = tokens.slice(2);
  const kept: string[] = [];
  // One directory at most, wherever it is among the options: a value an option takes is not one.
  let directory = false;
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index] ?? '';
    const valued = /^(?:-p|--port|-H|--hostname)$/u.test(token);
    const inline = /^(?:--port|--hostname)=\S+$/u.test(token);
    if (valued && rest[index + 1] !== undefined) {
      kept.push(token, rest[index + 1] ?? '');
      index += 1;
    } else if (inline) {
      kept.push(token);
    } else if (directory || token.startsWith('-')) {
      const turbopack = /^--turbo(?:pack)?$/u.test(token)
        ? '; upwind dev runs Turbopack, Next.js’s default, so leaving it out changes nothing'
        : '';
      return {
        manual: `the ${kind} script passes \`${token}\` to \`next ${kind}\`, which \`upwind ${kind}\` does not take: change \`${trimmed}\` yourself (\`upwind ${kind} --help\` lists what it takes)${turbopack}`,
      };
    } else {
      directory = true;
      kept.push(token);
    }
  }
  return { script: ['upwind', kind, ...kept].join(' ') };
}

/** The script a project without one gets, pointing at the same directory as its build. */
export function defaultScript(kind: 'build' | 'dev', directory: string): string {
  if (directory === '.') return `upwind ${kind}`;
  const named = directory.startsWith('-') ? `./${directory}` : directory;
  const target = /^[\p{L}\p{M}\p{N}_./@+-]+$/u.test(named) ? named : `"${named}"`;
  return `upwind ${kind} ${target}`;
}
