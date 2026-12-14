export const CONTENT_SCHEMA_VERSION = 1 as const;

export type ContentKind = 'word' | 'phrase' | 'expression';
export type ContentStatus = 'draft' | 'reviewed' | 'published' | 'retired';
export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2';
export type PartOfSpeech =
  | 'noun' | 'verb' | 'adjective' | 'adverb' | 'pronoun'
  | 'determiner' | 'preposition' | 'conjunction' | 'interjection'
  | 'numeral' | 'auxiliary' | 'infinitive-marker';
export type EvidenceSource = 'project' | 'cefr-j' | 'ngsl' | 'ngsl-spoken' | 'britfone' | 'tatoeba';

export interface ContentEntry {
  /** Project-owned identity; never a source row number or ranking. */
  id: string;
  kind: ContentKind;
  text: string;
  normalizedText: string;
  status: ContentStatus;
  pronunciation?: {
    /** Verbatim Britfone variants; no automatic display conversion. */
    rawVariants: Array<{
      variant: number; ipa: string;
      /** Editorial context for selected pilot entries; absence means unclassified. */
      usage?: 'primary' | 'alternate' | 'weak' | 'inflected';
      context?: string;
    }>;
    /** Separately reviewed learner-facing British IPA, when available. */
    displayIpa?: string;
    /** Raw Britfone variant selected for displayIpa; kept separate from raw IPA. */
    displaySourceVariant?: number;
  };
}

export interface LearningItem {
  /** Future learning state refers to this project-owned ID. */
  id: string;
  entryId: string;
  /** Project-owned sense identity within an entry, e.g. financial-institution. */
  senseKey: string;
  cefrLevel: CefrLevel;
  partOfSpeech?: PartOfSpeech;
  meaning: { primaryZh: string; additionalZh?: string[] };
  topic?: string;
  /** Source-independent ranking result from 0 to 100. */
  priorityScore: number;
  status: ContentStatus;
}

export interface ExampleSentence {
  id: string;
  learningItemId: string;
  english: string;
  chinese: string;
  origin: {
    source: 'project' | 'tatoeba';
    externalSentenceId?: string;
    externalTranslationId?: string;
    /** English is verbatim Tatoeba, while Chinese was adapted for the learner. */
    translationAdaptedByProject?: true;
  };
  status: ContentStatus;
}

export interface SourceEvidence {
  id: string;
  target: { kind: 'entry' | 'item' | 'example'; id: string };
  source: EvidenceSource;
  sourceVersion: string;
  recordId: string;
  /** Audit/import-only source fields. Learning features do not receive these. */
  metadata?: Record<string, string>;
}

export interface LearningContentCatalog {
  schemaVersion: typeof CONTENT_SCHEMA_VERSION;
  contentVersion: string;
  entries: ContentEntry[];
  items: LearningItem[];
  examples: ExampleSentence[];
  evidence: SourceEvidence[];
}
