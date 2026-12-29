// stub-next-cache.mjs <directory>: takes `navigation` and `prefetch`, which vinext 1.4.9 does not
// export, from an empty module instead of `next/cache`. A look behind a build that stops, never a result.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

writeFileSync(
  'stub.ts',
  'export async function navigation() {}\nexport async function prefetch() {}\n',
);
const [root] = process.argv.slice(2);
for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
  const file = path.join(root, name);
  if (!/\.tsx?$/u.test(name)) continue;
  const source = readFileSync(file, 'utf8');
  const stubbed = source.replace(
    /(import \{[^}]*\b(?:navigation|prefetch)\b[^}]*\} from )'next\/cache'/gu,
    `$1'${path.relative(path.dirname(file), 'stub')}'`,
  );
  if (stubbed !== source) writeFileSync(file, stubbed);
}
