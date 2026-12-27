import { parseAst } from 'rolldown/parseAst';

import { isRecord } from './files.ts';

/**
 * What Upwind's own configuration already gives a deployment, read and never run. Only what the file
 * plainly says counts: a name in a comment, or one that is put together as the file runs, does not.
 */

/** The value of a field an object literal writes out, by its name. */
function valueOf(node: Readonly<Record<string, unknown>>, name: string): unknown {
  const properties = Array.isArray(node['properties']) ? (node['properties'] as unknown[]) : [];
  for (const property of properties) {
    if (isRecord(property) && isRecord(property['key']) && property['computed'] !== true) {
      const { key } = property;
      if ((key['name'] ?? key['value']) === name) {
        return property['value'];
      }
    }
  }
  return undefined;
}

/** Whether an object literal in what was parsed has the secret in its `deploy.secrets`. */
function names(node: unknown, secret: string): boolean {
  if (Array.isArray(node)) {
    return node.some((each) => names(each, secret));
  }
  if (!isRecord(node)) {
    return false;
  }
  const deploy = valueOf(node, 'deploy');
  const secrets = isRecord(deploy) ? valueOf(deploy, 'secrets') : undefined;
  const listed = isRecord(secrets) && Array.isArray(secrets['elements']) ? secrets['elements'] : [];
  return (
    listed.some((each) => isRecord(each) && each['value'] === secret) ||
    Object.values(node).some((each) => names(each, secret))
  );
}

/** Whether the configuration lists the secret in `deploy.secrets`. */
export function namesSecret(file: string, text: string, secret: string): boolean {
  // JSON, with comments or without, is an expression once it is in parentheses.
  const source = file.endsWith('.ts') ? text : `(${text}\n)`;
  try {
    return names(parseAst(source, { lang: 'ts', sourceType: 'module' }, file), secret);
  } catch {
    return false;
  }
}
