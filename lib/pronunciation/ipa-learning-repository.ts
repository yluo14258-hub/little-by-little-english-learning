import catalog from '../../data/learning-content/ipa-learning-v1.json';
import { pronunciationDataRepository } from './repository';
import type { PronunciationDataRepository } from './repository';

export type IpaPhonemeCategory = 'monophthong' | 'diphthong' | 'consonant';
export type IpaPhonemeStatus = 'draft';

export interface IpaLearningUnit {
  phonemeId: string;
  symbol: string;
  category: IpaPhonemeCategory;
  order: number;
  explanationZh: string;
  example: {
    entryId: string;
    learningItemId: string;
    word: string;
    displayIpa: string;
    meaningZh: string;
    britfoneRecordId: string;
    britfoneVersion: string;
    britfoneUrl: string;
    britfoneLicense: 'MIT';
    britfoneAttribution: string;
  };
  phonemeAudio: { status: 'unavailable' };
  status: IpaPhonemeStatus;
  curriculumReference: { name: string; url: string; role: 'classification-reference' };
}

export interface IpaLearningRepository {
  listPreviewUnits(): Promise<IpaLearningUnit[]>;
}

/** Resolves each hand-checked mapping through the Stage 8 reviewed Pronunciation Repository. */
export function createIpaLearningRepository(
  pronunciation: PronunciationDataRepository = pronunciationDataRepository,
): IpaLearningRepository {
  return {
    async listPreviewUnits() {
      const units: IpaLearningUnit[] = [];
      for (const candidate of catalog.units) {
        if (!/^ph-[a-z0-9-]+$/.test(candidate.phonemeId) ||
            !(['monophthong', 'diphthong', 'consonant'] as string[]).includes(candidate.category) ||
            candidate.status !== 'draft' || candidate.phonemeAudio !== 'unavailable') {
          throw new Error(`Invalid IPA preview definition: ${candidate.phonemeId}`);
        }
        const record = await pronunciation.getLearningItem(candidate.example.learningItemId);
        if (!record || record.entry.id !== candidate.example.entryId || record.entry.status !== 'reviewed' ||
            record.item.status !== 'reviewed' || record.ipa.status !== 'confirmed' || !record.ipa.displayIpa ||
            !record.ipa.displayIpa.includes(candidate.symbol.slice(1, -1)) ||
            !record.ipa.sources.some(source => source.version === candidate.britfoneVersion && source.recordId === candidate.britfoneRecordId)) {
          throw new Error(`IPA preview mapping failed provenance validation: ${candidate.phonemeId}`);
        }
        const variant = record.ipa.rawVariants.find(row => row.variant === record.ipa.displaySourceVariant);
        if (!variant) throw new Error(`IPA preview mapping has no selected Britfone variant: ${candidate.phonemeId}`);
        units.push({
          phonemeId: candidate.phonemeId,
          symbol: candidate.symbol,
          category: candidate.category as IpaPhonemeCategory,
          order: candidate.order,
          explanationZh: candidate.explanationZh,
          example: {
            entryId: record.entry.id,
            learningItemId: record.item.id,
            word: record.entry.text,
            displayIpa: record.ipa.displayIpa,
            meaningZh: record.item.meaning.primaryZh,
            britfoneRecordId: candidate.britfoneRecordId,
            britfoneVersion: candidate.britfoneVersion,
            britfoneUrl: catalog.britfoneSourceUrl,
            britfoneLicense: catalog.britfoneLicense as 'MIT',
            britfoneAttribution: catalog.britfoneAttribution,
          },
          phonemeAudio: { status: 'unavailable' },
          status: candidate.status as IpaPhonemeStatus,
          curriculumReference: { name: 'British Council Sounds Right', url: catalog.inventoryReferenceUrl, role: 'classification-reference' },
        });
      }
      return units.sort((a, b) => a.order - b.order);
    },
  };
}

export const ipaLearningRepository = createIpaLearningRepository();
