/**
 * Detective module boundary.
 *
 * Confirmed rules:
 * - Renders the 10-room catalog board, static Vocabulary Guide, X elimination controls,
 *   remaining-room count, and two sequential final room guesses.
 * - Has no query path to secrets or final question counts.
 */

export {VOCABULARY_GUIDE, type VocabularyGuideItem} from './vocabularyGuide';
export {DetectivePage} from './DetectivePage';
