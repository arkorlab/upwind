import { llmsTxt } from '@/lib/docs/agents.ts';

/** `/llms.txt` (llmstxt.org): the documentation's index, for an agent. Prerendered. */

export const dynamic = 'force-static';

export async function GET(): Promise<Response> {
  return new Response(await llmsTxt(), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
