import { reviewedGoldenContentRepository } from '../content/local';
import type { ContentRepository } from '../content/repository';

export interface SpeakingPracticeItem {
  id: string;
  entryId: string;
  learningItemId: string;
  entryText: string;
  entryKind: 'word' | 'phrase' | 'expression';
  cefrLevel: string;
  english: string;
  chinese: string;
}

/** Speaking can only use examples that are already reviewed in the shared Content Repository. */
export function createSpeakingRepository(content: ContentRepository = reviewedGoldenContentRepository) {
  return {
    async listItems(): Promise<SpeakingPracticeItem[]> {
      const records = await content.listItems();
      return records.flatMap(({ entry, item, examples }) => {
        if (entry.status !== 'reviewed' || item.status !== 'reviewed') return [];
        return examples.filter(example => example.status === 'reviewed').map(example => ({
          id: example.id,
          entryId: entry.id,
          learningItemId: item.id,
          entryText: entry.text,
          entryKind: entry.kind,
          cefrLevel: item.cefrLevel,
          english: example.english,
          chinese: example.chinese,
        }));
      });
    },
  };
}

export const speakingRepository = createSpeakingRepository();
