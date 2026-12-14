import { CONTENT_SCHEMA_VERSION, type ContentEntry, type ExampleSentence, type LearningContentCatalog, type LearningItem, type SourceEvidence } from '../types';
import { assertValidContent, normalizeEnglish } from '../validate';
import { normalizePartOfSpeech, type CefrCandidate, type FrequencyEvidence, type IpaCandidate, type SentenceCandidate } from './adapters';
import { PILOT_PRIORITY_VERSION, pilotPriority } from './priority';

/** Editorial decisions carry the permanent IDs and Chinese meanings; sources supply candidates/evidence only. */
export interface ImportPlan {
  contentVersion: string;
  entries: Array<Pick<ContentEntry, 'id' | 'kind' | 'text' | 'status'> & {
    displayIpa?: string;
    variantAnnotations?: Array<{ variant: number; usage: 'primary' | 'alternate' | 'weak' | 'inflected'; context?: string }>;
  }>;
  items: Array<Omit<LearningItem, 'cefrLevel' | 'partOfSpeech' | 'priorityScore'> & {
    cefrLevel?: LearningItem['cefrLevel']; partOfSpeech?: string; priorityScore?: number;
    /** Raw CEFR-J headword when an editorial display form selects one slash-separated variant. */
    cefrSourceHeadword?: string;
  }>;
  examples: Array<Pick<ExampleSentence, 'id' | 'learningItemId' | 'status'> & (
    { source: 'project'; english: string; chinese: string; sourceCandidate?: {
      englishId: string; chineseId: string; use: 'adapted' | 'reference-only';
    } } |
    { source: 'tatoeba'; englishId: string; chineseId: string; chineseOverride?: string }
  )>;
}
export interface ImportSources {
  cefrJ?: { version: string; records: CefrCandidate[] };
  ngsl?: { version: string; records: FrequencyEvidence[] };
  ngslSpoken?: { version: string; records: FrequencyEvidence[] };
  britfone?: { version: string; records: IpaCandidate[] };
  tatoeba?: { version: string; records: SentenceCandidate[] };
}

export function importLearningContent(plan: ImportPlan, sources: ImportSources = {}): LearningContentCatalog {
  const evidence: SourceEvidence[] = [];
  const addEvidence = (target: SourceEvidence['target'], source: SourceEvidence['source'], version: string, recordId: string, metadata?: Record<string, string>) => {
    const suffix = evidence.filter(record => record.target.kind === target.kind && record.target.id === target.id && record.source === source).length + 1;
    const prefixLength = target.kind === 'example' ? 3 : 4; // ex_ is shorter than ent_ / itm_.
    evidence.push({ id: `ev_${target.id.slice(prefixLength)}-${target.kind}-${source}-${suffix}`, target, source, sourceVersion: version, recordId, metadata });
  };
  const entries: ContentEntry[] = plan.entries.map(choice => {
    const normalizedText = normalizeEnglish(choice.text);
    const matches = choice.kind === 'word' ? sources.britfone?.records.filter(record => record.normalizedText === normalizedText) ?? [] : [];
    const annotatedVariants = new Set<number>();
    for (const annotation of choice.variantAnnotations ?? []) {
      if (!matches.some(record => record.variant === annotation.variant)) throw new Error(`${choice.id}: pronunciation annotation has no Britfone variant ${annotation.variant}`);
      if (annotatedVariants.has(annotation.variant)) throw new Error(`${choice.id}: duplicate pronunciation annotation ${annotation.variant}`);
      annotatedVariants.add(annotation.variant);
    }
    const rawVariants = matches.map(record => {
      const annotation = choice.variantAnnotations?.find(row => row.variant === record.variant);
      return { variant: record.variant, ipa: record.rawIpa,
        ...(annotation ? { usage: annotation.usage, ...(annotation.context ? { context: annotation.context } : {}) } : {}) };
    });
    const entry: ContentEntry = {
      id: choice.id, kind: choice.kind, text: choice.text, normalizedText, status: choice.status,
      ...((rawVariants.length || choice.displayIpa) ? { pronunciation: { rawVariants, ...(choice.displayIpa ? { displayIpa: choice.displayIpa } : {}) } } : {}),
    };
    addEvidence({ kind: 'entry', id: entry.id }, 'project', plan.contentVersion, entry.id);
    for (const match of matches) addEvidence({ kind: 'entry', id: entry.id }, 'britfone', sources.britfone!.version, match.recordId, { rawIpa: match.rawIpa });
    return entry;
  });
  const entryById = new Map(entries.map(entry => [entry.id, entry]));
  const items: LearningItem[] = plan.items.map(choice => {
    const entry = entryById.get(choice.entryId);
    if (!entry) throw new Error(`${choice.id}: missing entry ${choice.entryId}`);
    const pos = choice.partOfSpeech ? normalizePartOfSpeech(choice.partOfSpeech) : undefined;
    const cefrSourceText = choice.cefrSourceHeadword ? normalizeEnglish(choice.cefrSourceHeadword) : entry.normalizedText;
    if (choice.cefrSourceHeadword && !choice.cefrSourceHeadword.split('/').some(form => normalizeEnglish(form) === entry.normalizedText)) {
      throw new Error(`${choice.id}: display form is not in CEFR-J source headword`);
    }
    const cefrMatch = sources.cefrJ?.records.find(record => record.normalizedText === cefrSourceText && (!pos || record.partOfSpeech === pos) && (!choice.cefrLevel || record.cefrLevel === choice.cefrLevel));
    const cefrLevel = choice.cefrLevel ?? cefrMatch?.cefrLevel;
    if (!cefrLevel) throw new Error(`${choice.id}: CEFR level needs editorial value or matching CEFR-J record`);
    const frequency = sources.ngsl?.records.find(record => record.normalizedText === entry.normalizedText);
    const spoken = sources.ngslSpoken?.records.find(record => record.normalizedText === entry.normalizedText);
    const priorityScore = choice.priorityScore ?? pilotPriority(frequency?.rank, spoken?.rank);
    const item: LearningItem = {
      id: choice.id, entryId: choice.entryId, senseKey: choice.senseKey, cefrLevel,
      ...(pos ? { partOfSpeech: pos } : {}), meaning: choice.meaning, topic: choice.topic,
      priorityScore, status: choice.status,
    };
    addEvidence({ kind: 'item', id: item.id }, 'project', plan.contentVersion, item.id,
      { priorityAlgorithm: choice.priorityScore === undefined ? PILOT_PRIORITY_VERSION : 'editorial' });
    if (cefrMatch && sources.cefrJ) addEvidence({ kind: 'item', id: item.id }, 'cefr-j', sources.cefrJ.version, cefrMatch.recordId, cefrMatch.metadata);
    if (frequency && sources.ngsl) addEvidence({ kind: 'item', id: item.id }, 'ngsl', sources.ngsl.version, frequency.recordId, frequency.metadata);
    if (spoken && sources.ngslSpoken) addEvidence({ kind: 'item', id: item.id }, 'ngsl-spoken', sources.ngslSpoken.version, spoken.recordId, spoken.metadata);
    return item;
  });
  const examples: ExampleSentence[] = plan.examples.map(choice => {
    const ids = choice.source === 'tatoeba' ? choice : choice.sourceCandidate;
    const candidate = ids ? sources.tatoeba?.records.find(row => row.englishId === ids.englishId && row.chineseId === ids.chineseId) : undefined;
    if (ids && !candidate) throw new Error(`${choice.id}: Tatoeba pair ${ids.englishId}/${ids.chineseId} not found`);
    if (choice.source === 'tatoeba' && choice.chineseOverride !== undefined && !choice.chineseOverride.trim()) {
      throw new Error(`${choice.id}: Chinese adaptation cannot be empty`);
    }
    const translationAdapted = choice.source === 'tatoeba' && choice.chineseOverride !== undefined && choice.chineseOverride !== candidate!.chinese;
    const example: ExampleSentence = choice.source === 'project'
      ? { id: choice.id, learningItemId: choice.learningItemId, english: choice.english, chinese: choice.chinese, origin: { source: 'project' }, status: choice.status }
      : { id: choice.id, learningItemId: choice.learningItemId, english: candidate!.english, chinese: choice.chineseOverride ?? candidate!.chinese,
        origin: { source: 'tatoeba', externalSentenceId: choice.englishId, externalTranslationId: choice.chineseId,
          ...(translationAdapted ? { translationAdaptedByProject: true as const } : {}) }, status: choice.status };
    const editorialMetadata: Record<string, string> | undefined = choice.source === 'project' && choice.sourceCandidate
      ? { editorialOrigin: choice.sourceCandidate.use === 'reference-only' ? 'project-authored' : 'project-adapted' }
      : translationAdapted ? { translationAdaptedByProject: 'true' } : undefined;
    addEvidence({ kind: 'example', id: example.id }, 'project', plan.contentVersion, example.id, editorialMetadata);
    if (ids) addEvidence({ kind: 'example', id: example.id }, 'tatoeba', sources.tatoeba!.version, ids.englishId,
      { translationId: ids.chineseId,
        ...(choice.source === 'project' ? { candidateOnly: 'true', originalEnglish: candidate!.english, originalChinese: candidate!.chinese } : {}),
        ...(translationAdapted ? { originalChinese: candidate!.chinese, finalChineseSource: 'project' } : {}) });
    return example;
  });
  const catalog: LearningContentCatalog = { schemaVersion: CONTENT_SCHEMA_VERSION, contentVersion: plan.contentVersion, entries, items, examples, evidence };
  assertValidContent(catalog);
  return catalog;
}
