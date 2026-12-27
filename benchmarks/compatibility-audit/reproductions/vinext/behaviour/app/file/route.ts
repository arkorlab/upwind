import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const dynamic = 'force-dynamic';

export async function GET() {
  return new Response(await readFile(path.join(process.cwd(), 'message.txt'), 'utf8'));
}
