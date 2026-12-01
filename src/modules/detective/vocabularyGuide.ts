/**
 * Static Vocabulary Guide copy for the Detective module.
 *
 * Confirmed rules (PROJECT_SPEC.md section 7 & IMPLEMENTATION_PLAN.md Phase 1):
 * - This is static hint copy for spoken questions in the external meeting.
 * - It is not a question table, and selecting an item does not submit anything.
 */

export const VOCABULARY_GUIDE = [
  'Sofa',
  'Two chairs',
  'Three books',
  'TV',
  'Two lamps',
  'Table',
  'Two plants',
] as const;

export type VocabularyGuideItem = (typeof VOCABULARY_GUIDE)[number];
