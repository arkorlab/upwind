import type { ProjectConfig } from './project-config.ts';

/**
 * Cron jobs that ran by `vercel.json` until a file of ours was put beside it, said rather than
 * dropped. A native Node build schedules none wherever they are declared, so it is not told to copy
 * them, which it would refuse.
 */
export function warnOfCronsNotRead(
  { cronsNotRead = 0, file = '' }: ProjectConfig,
  target: 'node' | 'workers',
): void {
  if (cronsNotRead === 0) {
    return;
  }
  const jobs = `vercel.json declares ${String(cronsNotRead)} cron ${cronsNotRead === 1 ? 'job' : 'jobs'}`;
  const instead =
    target === 'node'
      ? 'a native Node deployment runs no cron jobs, so call their routes from a scheduler of yours'
      : `${file} is there, so it alone is read, and it names no \`crons\`. Copy them into ${file}, or write \`crons: []\` there if they are not to run`;
  console.warn(`@stayingupwind/adapter: ${jobs}, and this build has none of them: ${instead}.`);
}
