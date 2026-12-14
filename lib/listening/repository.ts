import { reviewedGoldenContentRepository } from '../content/local';
import type { ContentRepository, LearningContentRecord } from '../content/repository';

/** Editorial selection only: all question and choice text is resolved from reviewed Examples. */
const QUESTION_EXAMPLE_IDS = [
  ['ex_bank-work', 'ex_bank-work', 'ex_advice-need', 'ex_decide-let'],
  ['ex_advice-need', 'ex_advice-need', 'ex_bank-work', 'ex_decide-let'],
  ['ex_decide-let', 'ex_decide-let', 'ex_bank-work', 'ex_advice-need'],
  ['ex_apple-eat', 'ex_apple-eat', 'ex_ice-cream-want', 'ex_comfortable-chair'],
  ['ex_ice-cream-want', 'ex_ice-cream-want', 'ex_apple-eat', 'ex_comfortable-chair'],
  ['ex_water-boil', 'ex_water-boil', 'ex_good-morning-hello', 'ex_watch-tv'],
  ['ex_good-morning-hello', 'ex_good-morning-hello', 'ex_water-boil', 'ex_watch-tv'],
  ['ex_have-to-go', 'ex_have-to-go', 'ex_journey-pleasant', 'ex_next-to-sit'],
  ['ex_next-to-sit', 'ex_next-to-sit', 'ex_comfortable-chair', 'ex_bank-work'],
  ['ex_colour-car', 'ex_colour-car', 'ex_comfortable-chair', 'ex_apple-eat'],
] as const;

export interface ListeningChoice { exampleId: string; text: string }
export interface ListeningQuestion {
  id: string;
  entryId: string;
  learningItemId: string;
  exampleId: string;
  english: string;
  chinese: string;
  choices: ListeningChoice[];
  correctChoiceId: string;
}

/** Resolve a deliberately small fixed question set through the reviewed Content Repository. */
export function createListeningRepository(content: ContentRepository = reviewedGoldenContentRepository) {
  return {
    async listQuestions(): Promise<ListeningQuestion[]> {
      const records = await content.listItems();
      const examples = new Map<string, { record: LearningContentRecord; example: LearningContentRecord['examples'][number] }>();
      for (const record of records) {
        if (record.entry.status !== 'reviewed' || record.item.status !== 'reviewed') continue;
        for (const example of record.examples) if (example.status === 'reviewed') examples.set(example.id, { record, example });
      }
      const questions: ListeningQuestion[] = [];
      for (const [id, correctId, firstDistractorId, secondDistractorId] of QUESTION_EXAMPLE_IDS) {
        const correct = examples.get(correctId);
        const distractors = [examples.get(firstDistractorId), examples.get(secondDistractorId)];
        if (!correct || correct.example.id !== id || distractors.some(row => !row)) continue;
        const rows = [correct, ...distractors] as Array<NonNullable<typeof correct>>;
        const choices = rows.map(({ example }) => ({ exampleId: example.id, text: example.chinese }));
        if (new Set(choices.map(choice => choice.text.trim())).size !== choices.length) continue;
        questions.push({
          id, entryId: correct.record.entry.id, learningItemId: correct.record.item.id, exampleId: correct.example.id,
          english: correct.example.english, chinese: correct.example.chinese, choices, correctChoiceId: correct.example.id,
        });
      }
      return questions;
    },
  };
}

export const listeningRepository = createListeningRepository();
