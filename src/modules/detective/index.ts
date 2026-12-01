/**
 * Detective module boundary.
 *
 * Confirmed rules:
 * - Builds the consolidated Room Items Hint from the saved room contents.
 * - The Detective receives the combined vocabulary only, never a room-to-item mapping.
 * - Has no query path to secrets or final question counts.
 */

export {buildVocabularyGuide, type VocabularyGuideItem} from './vocabularyGuide';
export * from './detectiveApi';
export {DetectivePage} from './DetectivePage';
