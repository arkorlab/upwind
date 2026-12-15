import { llmsFullTxt } from '@/lib/docs/agents.ts';

export const dynamic = 'force-static';

export async function GET(): Promise<Response> {
  return new Response(await llmsFullTxt('ja'), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
