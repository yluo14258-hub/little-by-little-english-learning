import { assertValidContent } from './validate';
import type { ContentKind, CefrLevel, ContentEntry, ExampleSentence, LearningContentCatalog, LearningItem, SourceEvidence } from './types';

export type BritfonePronunciationEvidence = SourceEvidence & { source: 'britfone' };
export type CefrLevelEvidence = SourceEvidence & { source: 'cefr-j' };

export interface LearningContentRecord {
  entry: ContentEntry;
  item: LearningItem;
  examples: ExampleSentence[];
}
export interface ContentRepository {
  readonly contentVersion: string;
  getItem(id: string): Promise<LearningContentRecord | undefined>;
  /** Britfone provenance for an Entry that is visible to learning features. */
  getPronunciationEvidence(entryId: string): Promise<BritfonePronunciationEvidence[]>;
  /** CEFR-J level evidence for a LearningItem that is visible to learning features. */
  getCefrEvidence(learningItemId: string): Promise<CefrLevelEvidence[]>;
  listItems(filter?: { kind?: ContentKind; cefrLevel?: CefrLevel }): Promise<LearningContentRecord[]>;
}

/** Learning features see visible project content; explicit provenance lookups expose only relevant source records. */
export function createContentRepository(catalog: LearningContentCatalog, options: { includeUnpublished?: boolean; includeReviewed?: boolean } = {}): ContentRepository {
  assertValidContent(catalog);
  const visible = (status: ContentEntry['status']) => status === 'published' ||
    (options.includeReviewed === true && status === 'reviewed') ||
    (options.includeUnpublished === true && status !== 'retired');
  const entries = new Map(catalog.entries.filter(entry => visible(entry.status)).map(entry => [entry.id, entry]));
  const examples = new Map<string, ExampleSentence[]>();
  for (const example of catalog.examples) if (visible(example.status)) {
    const list = examples.get(example.learningItemId) ?? [];
    list.push(example);
    examples.set(example.learningItemId, list);
  }
  const items = new Map<string, LearningContentRecord>();
  for (const item of catalog.items) {
    const entry = entries.get(item.entryId);
    if (visible(item.status) && entry) items.set(item.id, { entry, item, examples: examples.get(item.id) ?? [] });
  }
  return {
    contentVersion: catalog.contentVersion,
    getItem: async id => items.get(id),
    getPronunciationEvidence: async entryId => entries.has(entryId)
      ? catalog.evidence.filter((row): row is BritfonePronunciationEvidence =>
        row.target.kind === 'entry' && row.target.id === entryId && row.source === 'britfone')
      : [],
    getCefrEvidence: async learningItemId => items.has(learningItemId)
      ? catalog.evidence.filter((row): row is CefrLevelEvidence =>
        row.target.kind === 'item' && row.target.id === learningItemId && row.source === 'cefr-j')
      : [],
    listItems: async filter => [...items.values()].filter(record =>
      (!filter?.kind || record.entry.kind === filter.kind) &&
      (!filter?.cefrLevel || record.item.cefrLevel === filter.cefrLevel)),
  };
}
