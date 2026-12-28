/**
 * A literal directory only. Never interpret variable expansion or a second command as the name of
 * a folder. A quoted name keeps its spaces when the script is rewritten.
 */
function literalDirectory(token: string): string | undefined {
  const quote = token[0];
  const quoted = (quote === "'" || quote === '"') && token.endsWith(quote);
  const value = quoted ? token.slice(1, -1) : token;
  const literal = quoted ? /^[\p{L}\p{M}\p{N}_./@+ -]+$/u : /^[\p{L}\p{M}\p{N}_./@+-]+$/u;
  return literal.test(value) && !value.startsWith('-') ? value : undefined;
}

/** The directory the build script builds, where it names one: `site`, of `next build site`. */
export function buildDirectory(script: string): string | undefined {
  const named = /^(?:next|upwind)[\t ]+build[\t ]+(\S.*)$/u.exec(script.trim())?.[1];
  return named === undefined ? undefined : literalDirectory(named);
}

/** A build script is never run as a shell command by try, even when it starts with upwind. */
function buildScript(script: string): { readonly script: string } | { readonly manual: string } {
  const trimmed = script.trim();
  if (/^(?:next|upwind)[\t ]+build$/u.test(trimmed) || buildDirectory(trimmed) !== undefined) {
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
  const target = named.includes(' ') ? `"${named}"` : named;
  return `upwind ${kind} ${target}`;
}
