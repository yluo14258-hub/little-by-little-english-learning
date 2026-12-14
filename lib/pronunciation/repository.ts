import { reviewedGoldenContentRepository } from '../content/local';
import type { BritfonePronunciationEvidence, CefrLevelEvidence, ContentRepository } from '../content/repository';
import type { ContentEntry, ExampleSentence, LearningItem } from '../content/types';
import { createVocabularyDataRepository } from '../vocabulary/repository';
import type { VocabularyDataRepository, VocabularyLearningStatus, VocabularyStatusReadResult } from '../vocabulary/repository';
import type { LearningStateReadResult } from '../learning-state/types';

export type PronunciationIpaStatus = 'confirmed' | 'candidate' | 'source-limited' | 'unavailable';

export interface PronunciationIpaData {
  locale: 'en-GB';
  status: PronunciationIpaStatus;
  /** Reviewed learner-facing IPA. Never synthesized from raw IPA or TTS. */
  displayIpa?: string;
  /** Original Britfone variants remain verbatim and retain editorial usage notes. */
  rawVariants: NonNullable<ContentEntry['pronunciation']>['rawVariants'];
  /** An explicit link from the reviewed display form to its source variant. */
  displaySourceVariant?: number;
  sources: Array<{ source: 'britfone'; version: string; recordId: string; rawIpa?: string }>;
  limitation?: string;
}

export interface PronunciationLearningItemRecord {
  entry: ContentEntry;
  item: LearningItem;
  examples: ExampleSentence[];
  cefrEvidence: { status: 'source-backed' | 'source-unavailable'; sources: Array<{ source: 'cefr-j'; version: string; recordId: string }> };
  ipa: PronunciationIpaData;
  /** Entry-level IPA stays unassigned to a sense when multiple variants are ambiguous. */
  variantAssociation: 'entry-shared' | 'unresolved';
  /** Activity evidence is factual; there is no pronunciation score or mastery result. */
  learningStatus: VocabularyStatusReadResult<VocabularyLearningStatus>;
}

export interface PronunciationEntryRecord {
  entry: ContentEntry;
  learningItems: Array<Omit<PronunciationLearningItemRecord, 'entry' | 'ipa' | 'learningStatus'> & {
    learningStatus: VocabularyStatusReadResult<VocabularyLearningStatus>;
  }>;
  ipa: PronunciationIpaData;
}

export interface PronunciationDataRepository {
  listAvailable(): Promise<PronunciationEntryRecord[]>;
  getEntry(entryId: string): Promise<PronunciationEntryRecord | undefined>;
  getLearningItem(learningItemId: string): Promise<PronunciationLearningItemRecord | undefined>;
  getLearningStatus(entryId: string, learningItemId: string): VocabularyStatusReadResult<VocabularyLearningStatus>;
  loadLearningState(): LearningStateReadResult;
}

function createIpaData(
  entry: ContentEntry,
  evidence: BritfonePronunciationEvidence[],
): PronunciationIpaData {
  const pronunciation = entry.pronunciation;
  const rawVariants = pronunciation?.rawVariants ?? [];
  const sources = evidence.filter(row => row.source === 'britfone' && row.target.kind === 'entry')
    .map(row => ({
      source: 'britfone' as const,
      version: row.sourceVersion,
      recordId: row.recordId,
      ...(row.metadata?.rawIpa ? { rawIpa: row.metadata.rawIpa } : {}),
    }));
  const selectedVariant = rawVariants.find(row => row.variant === pronunciation?.displaySourceVariant);
  const displaySourceExists = Boolean(selectedVariant && sources.some(source => source.rawIpa === selectedVariant.ipa));
  const hasDisplay = Boolean(pronunciation?.displayIpa && sources.length && displaySourceExists);
  const hasSourceCandidate = rawVariants.length > 0 && sources.length > 0;
  const sourceMissing = Boolean(pronunciation?.displayIpa || rawVariants.length) && sources.length === 0;
  const status: PronunciationIpaStatus = hasDisplay ? 'confirmed'
    : hasSourceCandidate ? 'candidate'
    : sourceMissing ? 'source-limited'
    : 'unavailable';
  const limitation = status === 'candidate'
    ? '存在 Britfone 原始变体，但没有已确认的学习者展示 IPA。'
    : status === 'source-limited'
      ? '已有音标字段，但当前可见内容中没有可追溯的 Britfone 来源记录。'
      : status === 'unavailable'
        ? '当前没有可用的已确认英式 IPA；词条仍可按现有规则通过 Audio Service 朗读。'
        : undefined;

  return {
    locale: 'en-GB', status,
    ...(hasDisplay ? { displayIpa: pronunciation?.displayIpa } : {}),
    rawVariants,
    ...(hasDisplay && pronunciation?.displaySourceVariant !== undefined
      ? { displaySourceVariant: pronunciation.displaySourceVariant } : {}),
    sources,
    ...(limitation ? { limitation } : {}),
  };
}

function createCefrEvidence(evidence: CefrLevelEvidence[]): PronunciationLearningItemRecord['cefrEvidence'] {
  const sources = evidence.map(row => ({ source: 'cefr-j' as const, version: row.sourceVersion, recordId: row.recordId }));
  return { status: sources.length ? 'source-backed' : 'source-unavailable', sources };
}

/**
 * Pronunciation adapter over the reviewed Vocabulary and Content repositories.
 * It preserves the Golden allowlist and only exposes IPA provenance for visible
 * Entries; it does not introduce a second content or learning-state store.
 */
export function createPronunciationDataRepository(
  content: ContentRepository = reviewedGoldenContentRepository,
  vocabulary: VocabularyDataRepository = createVocabularyDataRepository(content),
): PronunciationDataRepository {
  async function fromItemRecords(itemRecords: Awaited<ReturnType<VocabularyDataRepository['listAvailable']>>): Promise<PronunciationEntryRecord | undefined> {
    if (!itemRecords.length || itemRecords.some(record => record.entry.kind !== 'word')) return undefined;
    const entry = itemRecords[0].entry;
    const evidence = await content.getPronunciationEvidence(entry.id);
    const ipa = createIpaData(entry, evidence);
    return {
      entry,
      ipa,
      learningItems: await Promise.all(itemRecords.map(async record => {
        const cefrEvidence = await content.getCefrEvidence(record.item.id);
        return {
          item: record.item,
          examples: record.examples,
          cefrEvidence: createCefrEvidence(cefrEvidence),
          variantAssociation: ipa.rawVariants.length > 1 ? 'unresolved' as const : 'entry-shared' as const,
          learningStatus: vocabulary.getLearningStatus(entry.id, record.item.id),
        };
      })),
    };
  }

  async function getEntry(entryId: string): Promise<PronunciationEntryRecord | undefined> {
    const itemRecords = (await vocabulary.listAvailable()).filter(record => record.entry.id === entryId);
    return fromItemRecords(itemRecords);
  }

  return {
    async listAvailable() {
      const records = await vocabulary.listAvailable();
      const grouped = new Map<string, typeof records>();
      for (const row of records) if (row.entry.kind === 'word') {
        grouped.set(row.entry.id, [...(grouped.get(row.entry.id) ?? []), row]);
      }
      const entries = await Promise.all([...grouped.values()].map(fromItemRecords));
      return entries.filter((row): row is PronunciationEntryRecord => row !== undefined);
    },
    getEntry,
    async getLearningItem(learningItemId) {
      const record = (await vocabulary.listAvailable()).find(row => row.item.id === learningItemId);
      if (!record) return undefined;
      const entry = await getEntry(record.entry.id);
      if (!entry) return undefined;
      const learningItem = entry.learningItems.find(row => row.item.id === learningItemId);
      if (!learningItem) return undefined;
      const status = vocabulary.getLearningStatus(record.entry.id, learningItemId);
      return {
        entry: record.entry,
        item: learningItem.item,
        examples: learningItem.examples,
        cefrEvidence: learningItem.cefrEvidence,
        ipa: entry.ipa,
          variantAssociation: learningItem.variantAssociation,
        learningStatus: status,
      };
    },
    getLearningStatus: (entryId, learningItemId) => vocabulary.getLearningStatus(entryId, learningItemId),
    loadLearningState: () => vocabulary.loadLearningState(),
  };
}

export const pronunciationDataRepository = createPronunciationDataRepository();
