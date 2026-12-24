import * as z from '../schema/index.ts';
import { MAX_TAG_LENGTH, TAG_KINDS } from './keys.ts';

/** The tag vocabulary shared by manifests and delivery records, without the other cache schemas. */
export const tagKindSchema = z.enum(TAG_KINDS);
export type TagKind = z.infer<typeof tagKindSchema>;

/**
 * One tag recorded by a build or generation; exact and case-sensitive. Its length is counted as
 * Next.js counts it (`validateTags`), and as a record's reader does (`packHeaderOf`): in UTF-16
 * units, as a string's own `length` is. `max` counts code points, and by those a tag of emoji could
 * be twice as long: the authority would take it, and no Function could read the record it is in.
 */
export const generationTagSchema = z.object({
  kind: tagKindSchema,
  value: z
    .string()
    .min(1)
    .refine((tag) => tag.length <= MAX_TAG_LENGTH, `a tag may have ${MAX_TAG_LENGTH} characters`),
});
export type GenerationTag = z.infer<typeof generationTagSchema>;
