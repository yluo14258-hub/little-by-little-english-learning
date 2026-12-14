import type { CefrCandidate, FrequencyEvidence, IpaCandidate } from './adapters';
import type { LearningContentCatalog } from '../types';
import { normalizeEnglish } from '../validate';
import type { CoreWordCandidate } from '../selection/core-words';
import type { CoreWordSlot } from '../selection/finalize-core-words';

export const CORE_CONTENT_VERSION = 'core-content-data-v1';
type SourceName = 'cefr-j' | 'ngsl' | 'ngsl-spoken' | 'britfone';
type Evidence = { id: string; entryId: string; source: SourceName; sourceVersion: string; recordId: string; matchedForm?: string; metadata: Record<string, string> };
export interface ExampleCandidate {
  id: string; entryId: string; englishSentenceId: string; mandarinTranslationId: string;
  english: string; chinese: string; matchedForms: string[];
  source: 'tatoeba'; snapshotDate: string; status: 'unreviewed';
}
export interface ExampleCandidatePool {
  version: 'core-example-candidates-v1'; source: 'tatoeba'; snapshotDate: string;
  inputSha256: Record<string, string>; directLinkRows: number; uniqueLinkedEnglishIds: number; linkedEnglishSentencesScanned: number;
  entries: ExampleCandidate[];
}
export interface CoreSources {
  cefrJ: { version: string; records: CefrCandidate[] };
  ngsl: { version: string; records: FrequencyEvidence[] };
  ngslSpoken: { version: string; records: FrequencyEvidence[] };
  britfone: { version: string; records: IpaCandidate[] };
}
type CoreEvidenceEntry = { entryId: string; cefrJ: Evidence[]; ngsl: Evidence[]; ngslSpoken: Evidence[]; britfone: Evidence[] };
type CoreCatalogEntry = {
  entryId: string; word: string; sourceEntryIds: string[]; aliases: string[]; relatedForms: CoreWordSlot['relatedForms'];
  cefr: CoreWordSlot['cefr']; partOfSpeech: string[];
  topics: { coreInventory: string[]; threshold: string[] };
  availability: { cefrJ: boolean; ngsl: boolean; ngslSpoken: boolean; britfone: boolean; tatoeba: boolean };
  counts: { cefrRecords: number; ngslRecords: number; ngslSpokenRecords: number; rawPronunciationVariants: number; exampleCandidates: number };
  editorialStatus: 'reviewed' | 'needsEditorialReview';
  existingLearningItemIds: string[];
  contentVersion: typeof CORE_CONTENT_VERSION;
};
type ItemSkeleton = {
  id: string; entryId: string; partOfSpeech: string; cefrLevels: Array<'A1' | 'A2'>;
  cefrRecordIds: string[]; existingLearningItemIds: string[];
  status: 'existingReviewed' | 'needsEditorialReview';
};
type Metric = { count: number; total: number; percent: number };
const metric = (count: number, total: number): Metric => ({ count, total, percent: total ? Math.round(count * 10000 / total) / 100 : 0 });
const sorted = (values: string[]) => [...new Set(values.filter(Boolean))].sort();
const evidenceId = (entryId: string, source: SourceName, recordId: string) => `evcore_${entryId.slice(4)}_${source}_${recordId}`;

/** Builds draft source data from the frozen list. It never creates a published LearningItem or ExampleSentence. */
export function integrateCoreContent(
  slots: CoreWordSlot[],
  selected: CoreWordCandidate[],
  sources: CoreSources,
  pool: ExampleCandidatePool,
  golden: LearningContentCatalog,
) {
  const bySelectedId = new Map(selected.map(entry => [entry.entryId, entry]));
  const byCefrRow = new Map(sources.cefrJ.records.map(record => [record.recordId, record]));
  const index = <T extends { normalizedText: string }>(records: T[]) => {
    const map = new Map<string, T[]>();
    for (const record of records) map.set(record.normalizedText, [...(map.get(record.normalizedText) ?? []), record]);
    return map;
  };
  const ngsl = index(sources.ngsl.records), spoken = index(sources.ngslSpoken.records), britfone = index(sources.britfone.records);
  const goldenEntry = new Map(golden.entries.map(entry => [entry.id, entry]));
  const goldenItems = new Map<string, typeof golden.items>();
  for (const item of golden.items) goldenItems.set(item.entryId, [...(goldenItems.get(item.entryId) ?? []), item]);
  const slotIds = new Set(slots.map(slot => slot.entryId));
  if (slotIds.size !== slots.length || slots.length !== 2081) throw new Error('Core Word List V1 must have 2,081 unique slots');
  if (pool.version !== 'core-example-candidates-v1' || pool.source !== 'tatoeba' ||
    pool.linkedEnglishSentencesScanned > pool.uniqueLinkedEnglishIds || pool.uniqueLinkedEnglishIds > pool.directLinkRows) {
    throw new Error('Unexpected Tatoeba candidate pool');
  }
  const candidatesBySlot = new Map<string, ExampleCandidate[]>();
  const candidateIds = new Set<string>(), candidatePairs = new Set<string>();
  for (const candidate of pool.entries) {
    if (!slotIds.has(candidate.entryId) || candidate.source !== 'tatoeba' || candidate.status !== 'unreviewed' || candidate.snapshotDate !== pool.snapshotDate ||
      !candidate.english.trim() || !candidate.chinese.trim() || !candidate.matchedForms.length || !/^cand_[a-z0-9-]+_\d+_\d+$/u.test(candidate.id) || 'learningItemId' in candidate) {
      throw new Error(`Invalid Tatoeba candidate: ${candidate.id}`);
    }
    const pair = `${candidate.entryId}:${candidate.englishSentenceId}:${candidate.mandarinTranslationId}`;
    if (candidateIds.has(candidate.id) || candidatePairs.has(pair)) throw new Error(`Duplicate Tatoeba candidate: ${candidate.id}`);
    candidateIds.add(candidate.id); candidatePairs.add(pair);
    const rows = [...(candidatesBySlot.get(candidate.entryId) ?? []), candidate];
    if (rows.length > 5) throw new Error(`Too many Tatoeba candidates: ${candidate.entryId}`);
    candidatesBySlot.set(candidate.entryId, rows);
  }
  const catalogEntries: CoreCatalogEntry[] = [];
  const evidenceEntries: CoreEvidenceEntry[] = [];
  const skeletons: ItemSkeleton[] = [];
  const sourceAnomalies: Array<{ entryId?: string; source: string; reason: string }> = [];
  const seenEvidenceIds = new Set<string>();
  const addEvidence = (entryId: string, source: SourceName, version: string, recordId: string, metadata: Record<string, string>, matchedForm?: string): Evidence => {
    const id = evidenceId(entryId, source, recordId);
    if (seenEvidenceIds.has(id)) throw new Error(`Duplicate source evidence: ${id}`);
    seenEvidenceIds.add(id);
    return { id, entryId, source, sourceVersion: version, recordId, ...(matchedForm ? { matchedForm } : {}), metadata };
  };
  for (const slot of slots) {
    const selectedEntries = slot.sourceEntryIds.map(id => {
      const entry = bySelectedId.get(id);
      if (!entry) throw new Error(`Missing source Entry: ${id}`);
      return entry;
    });
    const cefrRows = selectedEntries.flatMap(entry => entry.cefr.records.map(ref => {
      const source = byCefrRow.get(ref.row);
      if (!source || source.headword !== ref.headword || source.cefrLevel !== ref.level || source.partOfSpeech !== ref.partOfSpeech) {
        throw new Error(`CEFR-J evidence mismatch: ${entry.entryId}/${ref.row}`);
      }
      return source;
    }));
    const cefrSeen = new Set<string>();
    const cefrEvidence = cefrRows.map(row => {
      if (cefrSeen.has(row.recordId)) throw new Error(`Duplicate CEFR-J row in slot: ${slot.entryId}/${row.recordId}`);
      cefrSeen.add(row.recordId);
      return addEvidence(slot.entryId, 'cefr-j', sources.cefrJ.version, row.recordId,
        { headword: row.headword, CEFR: row.cefrLevel, POS: row.partOfSpeech,
          'CoreInventory 1': row.metadata['CoreInventory 1'] ?? '', 'CoreInventory 2': row.metadata['CoreInventory 2'] ?? '', Threshold: row.metadata.Threshold ?? '' });
    });
    const sourceForms = sorted([slot.word, ...slot.aliases, ...slot.relatedForms.map(row => row.form), ...Object.values(slot.formRule?.posForms ?? {})]);
    const pronunciationForms = sorted([...sourceForms, ...(slot.formRule?.abbreviations ?? []), ...(slot.formRule?.contextualForms ?? [])]);
    const gather = <T extends { normalizedText: string; recordId: string }>(forms: string[], table: Map<string, T[]>) => {
      const found = new Map<string, { record: T; form: string }>();
      for (const form of forms) for (const record of table.get(normalizeEnglish(form)) ?? []) {
        if (!found.has(record.recordId)) found.set(record.recordId, { record, form });
      }
      return [...found.values()].sort((a, b) => Number(a.record.recordId) - Number(b.record.recordId) || a.record.recordId.localeCompare(b.record.recordId));
    };
    const generalRows = gather(sourceForms, ngsl);
    const spokenRows = gather(sourceForms, spoken);
    const ipaRows = gather(pronunciationForms, britfone);
    const generalEvidence = generalRows.map(({ record, form }) => addEvidence(slot.entryId, 'ngsl', sources.ngsl.version, record.recordId,
      { Lemma: record.metadata.Lemma ?? form, 'SFI Rank': String(record.rank), SFI: record.metadata.SFI ?? '', 'Adjusted Frequency per Million (U)': record.metadata['Adjusted Frequency per Million (U)'] ?? '' }, form));
    const spokenEvidence = spokenRows.map(({ record, form }) => addEvidence(slot.entryId, 'ngsl-spoken', sources.ngslSpoken.version, record.recordId,
      { Lemma: record.metadata.Lemma ?? form, Rank: String(record.rank), SFI: record.metadata.SFI ?? '', U: record.metadata.U ?? '' }, form));
    const approvedPronunciation = goldenEntry.get(slot.entryId)?.pronunciation;
    const ipaEvidence = ipaRows.map(({ record, form }) => {
      const approved = approvedPronunciation?.rawVariants.find(row => row.variant === record.variant && row.ipa === record.rawIpa);
      return addEvidence(slot.entryId, 'britfone', sources.britfone.version, record.recordId,
        { form, variant: String(record.variant), rawIpa: record.rawIpa,
          ...(approved?.usage ? { usage: approved.usage } : {}), ...(approved?.context ? { context: approved.context } : {}) }, form);
    });
    for (const approved of approvedPronunciation?.rawVariants ?? []) if (!ipaEvidence.some(row =>
      row.metadata.variant === String(approved.variant) && row.metadata.rawIpa === approved.ipa)) {
      sourceAnomalies.push({ entryId: slot.entryId, source: 'britfone', reason: `Golden raw pronunciation variant ${approved.variant} not found in pinned source` });
    }
    const lowestRank = (rows: FrequencyEvidence[]) => rows.length ? Math.min(...rows.map(row => row.rank)) : null;
    const anchor = bySelectedId.get(slot.entryId)!;
    const selectedNgsl = anchor.ngsl?.rank ?? null, selectedSpoken = anchor.ngslSpoken?.rank ?? null;
    if (selectedNgsl !== null && selectedNgsl !== lowestRank(generalRows.map(row => row.record))) {
      sourceAnomalies.push({ entryId: slot.entryId, source: 'ngsl', reason: `Selection rank ${selectedNgsl}; scoped integration rank ${lowestRank(generalRows.map(row => row.record)) ?? 'missing'}` });
    }
    if (selectedSpoken !== null && selectedSpoken !== lowestRank(spokenRows.map(row => row.record))) {
      sourceAnomalies.push({ entryId: slot.entryId, source: 'ngsl-spoken', reason: `Selection rank ${selectedSpoken}; scoped integration rank ${lowestRank(spokenRows.map(row => row.record)) ?? 'missing'}` });
    }
    const topics = { coreInventory: sorted(cefrRows.flatMap(row => [row.metadata['CoreInventory 1'], row.metadata['CoreInventory 2']])),
      threshold: sorted(cefrRows.map(row => row.metadata.Threshold)) };
    const slotSkeletons: ItemSkeleton[] = slot.partOfSpeech.map(pos => {
      const matchingItems = slot.sourceEntryIds.flatMap(id => goldenItems.get(id) ?? []).filter(item => item.partOfSpeech === pos);
      const status: ItemSkeleton['status'] = matchingItems.length && matchingItems.every(item => item.status === 'reviewed' || item.status === 'published')
        ? 'existingReviewed' : 'needsEditorialReview';
      return { id: `skel_${slot.entryId.slice(4)}_${pos}`, entryId: slot.entryId, partOfSpeech: pos,
        cefrLevels: sorted(cefrRows.filter(row => row.partOfSpeech === pos).map(row => row.cefrLevel)) as Array<'A1' | 'A2'>,
        cefrRecordIds: sorted(cefrRows.filter(row => row.partOfSpeech === pos).map(row => row.recordId)),
        existingLearningItemIds: sorted(matchingItems.map(item => item.id)), status };
    });
    skeletons.push(...slotSkeletons);
    const editorialStatus: CoreCatalogEntry['editorialStatus'] = slotSkeletons.every(row => row.status === 'existingReviewed') ? 'reviewed' : 'needsEditorialReview';
    const candidates = candidatesBySlot.get(slot.entryId) ?? [];
    catalogEntries.push({ entryId: slot.entryId, word: slot.word, sourceEntryIds: slot.sourceEntryIds, aliases: slot.aliases,
      relatedForms: slot.relatedForms, cefr: slot.cefr, partOfSpeech: slot.partOfSpeech, topics,
      availability: { cefrJ: cefrEvidence.length > 0, ngsl: generalEvidence.length > 0, ngslSpoken: spokenEvidence.length > 0,
        britfone: ipaEvidence.length > 0, tatoeba: candidates.length > 0 },
      counts: { cefrRecords: cefrEvidence.length, ngslRecords: generalEvidence.length, ngslSpokenRecords: spokenEvidence.length,
        rawPronunciationVariants: ipaEvidence.length, exampleCandidates: candidates.length },
      editorialStatus, existingLearningItemIds: slot.existingLearningItemIds, contentVersion: CORE_CONTENT_VERSION });
    evidenceEntries.push({ entryId: slot.entryId, cefrJ: cefrEvidence, ngsl: generalEvidence, ngslSpoken: spokenEvidence, britfone: ipaEvidence });
  }
  const metricFor = (predicate: (entry: CoreCatalogEntry) => boolean) => {
    const matched = catalogEntries.filter(predicate).length;
    return { matched: metric(matched, slots.length), unmatched: metric(slots.length - matched, slots.length) };
  };
  const report = {
    version: CORE_CONTENT_VERSION, coreSlots: metric(slots.length, slots.length), underlyingEntries: metric(new Set(slots.flatMap(slot => slot.sourceEntryIds)).size, selected.length),
    cefrJ: metricFor(entry => entry.availability.cefrJ), ngsl: metricFor(entry => entry.availability.ngsl),
    ngslSpoken: metricFor(entry => entry.availability.ngslSpoken), britfone: metricFor(entry => entry.availability.britfone),
    britfoneVariants: { count: evidenceEntries.reduce((sum, entry) => sum + entry.britfone.length, 0),
      slotsWithMultipleVariants: metric(evidenceEntries.filter(entry => entry.britfone.length > 1).length, slots.length) },
    tatoeba: { withCandidates: metricFor(entry => entry.availability.tatoeba).matched,
      withoutCandidates: metricFor(entry => entry.availability.tatoeba).unmatched,
      candidatePairs: pool.entries.length, candidateCapacityUsed: metric(pool.entries.length, slots.length * 5) },
    multiPosCoreWords: metric(catalogEntries.filter(entry => entry.partOfSpeech.length > 1).length, slots.length),
    learningItemSkeletons: { count: skeletons.length, slotsWithSkeleton: metric(new Set(skeletons.map(row => row.entryId)).size, slots.length) },
    unresolvedSenseOrPos: metric(skeletons.filter(row => row.status === 'needsEditorialReview').length, skeletons.length),
    unresolvedPartOfSpeech: metric(skeletons.filter(row => !row.partOfSpeech || !row.cefrRecordIds.length).length, skeletons.length),
    coverageExceptions: {
      noBritfone: catalogEntries.filter(entry => !entry.availability.britfone).map(entry => entry.word),
      noTatoebaCandidate: catalogEntries.filter(entry => !entry.availability.tatoeba).map(entry => entry.word),
    },
    sourceAnomalies, sourceAnomalySlots: metric(new Set(sourceAnomalies.map(row => row.entryId).filter(Boolean)).size, slots.length),
    validationFailures: metric(0, slots.length),
  };
  return {
    catalog: { version: CORE_CONTENT_VERSION, slots: catalogEntries },
    evidence: { version: CORE_CONTENT_VERSION, entries: evidenceEntries },
    skeletons: { version: CORE_CONTENT_VERSION, entries: skeletons }, report,
  };
}
