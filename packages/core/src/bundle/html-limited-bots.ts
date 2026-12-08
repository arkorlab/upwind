import { runsBoundedHtmlLimitedBots } from '../request/blocking-metadata.ts';
import { unsafeSourcePatternReason } from '../request/pattern-safety.ts';
import * as z from '../schema/index.ts';
import { sourceRegexSchema } from '../util/regex-source.ts';

/**
 * The `htmlLimitedBots` pattern as a bundle carries it (`BundleConfig.htmlLimitedBots`): empty,
 * which Next.js reads as its own list, or one that compiles as Next.js compiles it, is safe to run
 * as a pattern, and runs within a bounded cost across the user agents the edge tests
 * (`runsBoundedHtmlLimitedBots`).
 */
export const htmlLimitedBotsSchema = z.union([
  z.literal(''),
  sourceRegexSchema.superRefine((pattern, ctx) => {
    const reason = unsafeSourcePatternReason(pattern, ['i']);
    if (reason !== undefined) {
      ctx.addIssue({ code: 'custom', message: `unusable pattern: ${reason}` });
      return;
    }
    if (!runsBoundedHtmlLimitedBots(pattern)) {
      ctx.addIssue({
        code: 'custom',
        message: 'htmlLimitedBots pattern exceeds bounded User-Agent evaluation cost',
      });
    }
  }),
]);
