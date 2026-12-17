import { llmsFullTxt } from '@/lib/docs/agents.ts';

/** `/llms-full.txt`: every documentation page's Markdown, in one file. Prerendered. */

export const dynamic = 'force-static';

export async function GET(): Promise<Response> {
  return new Response(await llmsFullTxt(), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
