/**
 * Builds the Detective's consolidated vocabulary hint from the saved room contents.
 *
 * Preserve each teacher-entered item exactly: no quantity prefixes, singular/plural
 * conversion, spelling normalization, or invented vocabulary.
 */
export function buildVocabularyGuide(
  roomContents: readonly (readonly string[])[],
): string[] {
  const seen = new Set<string>();
  const items: string[] = [];

  for (const roomItems of roomContents) {
    for (const rawItem of roomItems) {
      const item = rawItem.trim();
      if (item && !seen.has(item)) {
        seen.add(item);
        items.push(item);
      }
    }
  }

  return items;
}

export type VocabularyGuideItem = string;
