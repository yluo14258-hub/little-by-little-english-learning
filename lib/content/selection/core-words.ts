import type { CefrCandidate, FrequencyEvidence } from '../import/adapters';
import type { LearningContentCatalog } from '../types';
import { normalizeEnglish } from '../validate';

export const CORE_WORD_SELECTION_VERSION = 'core-word-selection-v1';
export type SelectionTier = 'core' | 'boundary' | 'deferred';
export interface VariantDecision { canonical: string; aliases: string[]; entryId?: string; review?: string }
export interface CoreWordCandidate {
  entryId: string;
  word: string;
  normalizedWord: string;
  aliases: string[];
  existingLearningItemIds: string[];
  cefr: { earliest: 'A1' | 'A2'; levels: Array<'A1' | 'A2'>; records: Array<{ row: string; headword: string; level: 'A1' | 'A2'; partOfSpeech: string }> };
  partOfSpeech: string[];
  ngsl: { rank: number; row: string; lemma: string } | null;
  ngslSpoken: { rank: number; row: string; lemma: string } | null;
  topics: { coreInventory: string[]; threshold: string[] };
  selection: { version: typeof CORE_WORD_SELECTION_VERSION; score: number; tier: SelectionTier; reasonCodes: string[] };
}
export interface SelectionResult {
  catalog: { version: typeof CORE_WORD_SELECTION_VERSION; entries: CoreWordCandidate[] };
  boundary: CoreWordCandidate[];
  report: {
    version: typeof CORE_WORD_SELECTION_VERSION;
    rawA1A2Records: number;
    excludedMultiwordRecords: number;
    excludedMultiwordHeadwords: number;
    excludedCliticRecords: number;
    uniqueWordEntries: number;
    slashHeadwordGroups: number;
    automaticVariantGroups: number;
    reviewVariantGroups: number;
    aliasForms: number;
    crossRecordVariantMerges: number;
    multiPosEntries: number;
    tiers: Record<SelectionTier, number>;
    levels: Record<SelectionTier, { A1: number; A2: number }>;
    pos: Record<SelectionTier, Record<string, number>>;
    ngsl: { matched: number; percent: number };
    ngslSpoken: { matched: number; percent: number };
    topicDistribution: Array<{ topic: string; core: number; boundary: number; deferred: number; total: number }>;
    topicCoverageWarnings: string[];
    coreWithoutTopicEvidence: number;
    coreFunctionWords: number;
    goldenEntries: { retained: number; core: number; boundary: number; deferred: number };
    exceptions: { reviewVariants: string[]; deferredA1: string[]; deferredFunctionWords: string[] };
  };
}

type Accumulator = { word: string; aliases: Set<string>; rows: CefrCandidate[]; review?: string; idOverride?: string };
const FUNCTION_POS = new Set(['auxiliary', 'pronoun', 'determiner', 'preposition', 'conjunction', 'infinitive-marker']);
const normalizeKey = (text: string) => normalizeEnglish(text);
const uniqueSorted = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
const percentage = (count: number, total: number) => total ? Math.round(count * 10000 / total) / 100 : 0;
const comparePriority = (a: CoreWordCandidate, b: CoreWordCandidate) => b.selection.score - a.selection.score || a.normalizedWord.localeCompare(b.normalizedWord, 'en');

/** Mirrors the project's ent_ slug convention; an explicit override handles a.m. vs am. */
export function stableWordEntryId(word: string): string {
  const slug = normalizeKey(word).normalize('NFKD').replace(/[\u0300-\u036f]/gu, '')
    .replace(/[’']/gu, '').replace(/\./gu, '').replace(/[^a-z0-9-]+/gu, '-')
    .replace(/^-|-$/gu, '');
  if (!slug) throw new Error(`Cannot create Entry ID from ${word}`);
  return `ent_${slug}`;
}

function rankBonus(rank: number | undefined, spoken: boolean): number {
  if (rank === undefined) return 0;
  if (spoken) return rank <= 250 ? 8 : rank <= 500 ? 6 : 4;
  return rank <= 300 ? 10 : rank <= 1000 ? 8 : rank <= 1800 ? 6 : rank <= 2500 ? 4 : 2;
}

/** Selection score is temporary evidence for this review, never a runtime curriculum dependency. */
export function scoreCoreWord(input: { level: 'A1' | 'A2'; ngslRank?: number; spokenRank?: number; hasTopic: boolean; multiPos: boolean; functionWord: boolean }): number {
  let score = input.level === 'A1' ? 70 : 60;
  score += rankBonus(input.ngslRank, false) + rankBonus(input.spokenRank, true);
  if (input.hasTopic) score += 2;
  if (input.multiPos) score += 1;
  if (input.functionWord) score += 3;
  if (input.level === 'A2' && input.ngslRank !== undefined && input.ngslRank > 1800 && input.spokenRank === undefined && !input.hasTopic) score -= 3;
  return score;
}

export function selectCoreWords(
  cefrRecords: CefrCandidate[],
  ngslRecords: FrequencyEvidence[],
  spokenRecords: FrequencyEvidence[],
  golden: LearningContentCatalog,
  decisions: Record<string, VariantDecision>,
  boundaryRescues: ReadonlySet<string> = new Set(),
  boundaryFlags: ReadonlyMap<string, string> = new Map(),
): SelectionResult {
  const source = cefrRecords.filter(row => row.cefrLevel === 'A1' || row.cefrLevel === 'A2');
  const goldenByWord = new Map(golden.entries.filter(row => row.kind === 'word').map(row => [row.normalizedText, row]));
  const goldenItems = new Map<string, string[]>();
  for (const item of golden.items) goldenItems.set(item.entryId, [...(goldenItems.get(item.entryId) ?? []), item.id]);
  const grouped = new Map<string, Accumulator>();
  const excludedMultiword = new Set<string>();
  let excludedMultiwordRecords = 0, excludedCliticRecords = 0;
  const seenSlash = new Set<string>();
  const crossRecordGroups = new Map<string, Set<string>>();

  for (const row of source) {
    const decision = row.headword.includes('/') ? decisions[row.headword] : undefined;
    if (row.headword.includes('/') && !decision && !row.headword.includes(' ')) throw new Error(`Missing variant decision: ${row.headword}`);
    if (decision) {
      const variants = row.headword.split('/');
      if (!variants.includes(decision.canonical) || decision.aliases.some(alias => !variants.includes(alias))) throw new Error(`Invalid variant decision: ${row.headword}`);
      seenSlash.add(row.headword);
    }
    const word = decision?.canonical ?? row.headword;
    if (word.includes(' ')) {
      excludedMultiword.add(row.headword);
      excludedMultiwordRecords++;
      continue;
    }
    if (word.startsWith("'")) { excludedCliticRecords++; continue; }
    const key = normalizeKey(word);
    let group = grouped.get(key);
    if (!group) {
      group = { word, aliases: new Set(), rows: [], review: decision?.review, idOverride: decision?.entryId };
      grouped.set(key, group);
    }
    if (decision?.review) group.review = decision.review;
    if (decision?.entryId) group.idOverride = decision.entryId;
    for (const alias of decision?.aliases ?? []) if (alias !== group.word) group.aliases.add(alias);
    group.rows.push(row);
    crossRecordGroups.set(key, (crossRecordGroups.get(key) ?? new Set()).add(row.headword));
  }
  const unmatchedDecisions = Object.keys(decisions).filter(key => !seenSlash.has(key));
  if (unmatchedDecisions.length) throw new Error(`Unused variant decisions: ${unmatchedDecisions.join(', ')}`);

  const rankIndex = (rows: FrequencyEvidence[]) => {
    const index = new Map<string, FrequencyEvidence>();
    for (const row of rows) if (!index.has(row.normalizedText) || row.rank < index.get(row.normalizedText)!.rank) index.set(row.normalizedText, row);
    return index;
  };
  const general = rankIndex(ngslRecords), spoken = rankIndex(spokenRecords);
  const ids = new Set<string>();
  const entries: CoreWordCandidate[] = [...grouped].map(([normalizedWord, group]): CoreWordCandidate => {
    const goldenEntry = goldenByWord.get(normalizedWord);
    const entryId = goldenEntry?.id ?? group.idOverride ?? stableWordEntryId(group.word);
    if (ids.has(entryId)) throw new Error(`Entry ID collision: ${entryId}`);
    ids.add(entryId);
    const aliases = uniqueSorted([...group.aliases]);
    const lookupKeys = uniqueSorted([normalizedWord, ...aliases.map(normalizeKey)]);
    const bestRank = (index: Map<string, FrequencyEvidence>) => lookupKeys.map(key => index.get(key)).filter((row): row is FrequencyEvidence => Boolean(row)).sort((a, b) => a.rank - b.rank)[0];
    const ngsl = bestRank(general), ngslSpoken = bestRank(spoken);
    const records = group.rows.map(row => ({ row: row.recordId, headword: row.headword, level: row.cefrLevel as 'A1' | 'A2', partOfSpeech: row.partOfSpeech }));
    const levels = uniqueSorted(records.map(row => row.level)) as Array<'A1' | 'A2'>;
    const partOfSpeech = uniqueSorted(records.map(row => row.partOfSpeech));
    const coreInventory = uniqueSorted(group.rows.flatMap(row => [row.metadata['CoreInventory 1'], row.metadata['CoreInventory 2']]));
    const threshold = uniqueSorted(group.rows.map(row => row.metadata.Threshold));
    const earliest: 'A1' | 'A2' = levels.includes('A1') ? 'A1' : 'A2';
    const hasTopic = coreInventory.length + threshold.length > 0;
    const functionWord = partOfSpeech.some(pos => FUNCTION_POS.has(pos)) ||
      (partOfSpeech.includes('adverb') && (earliest === 'A1' || (ngsl?.rank ?? Infinity) <= 1800 || (ngslSpoken?.rank ?? Infinity) <= 500));
    const score = scoreCoreWord({ level: earliest, ngslRank: ngsl?.rank, spokenRank: ngslSpoken?.rank, hasTopic, multiPos: partOfSpeech.length > 1, functionWord });
    const reasonCodes: string[] = [];
    if (ngsl === undefined) reasonCodes.push('missing-ngsl-evidence');
    if (ngslSpoken === undefined) reasonCodes.push('missing-spoken-evidence');
    if (!hasTopic) reasonCodes.push('no-topic-evidence');
    if (ngsl?.rank && ngsl.rank > 1800) reasonCodes.push('lower-general-frequency');
    if (ngslSpoken && ngslSpoken.rank <= 250) reasonCodes.push('high-spoken-frequency');
    if (earliest === 'A2') reasonCodes.push('a2-entry');
    if (partOfSpeech.length > 1) reasonCodes.push('multiple-pos-records');
    if (group.review) reasonCodes.push(`variant-review:${group.review}`);
    if (boundaryRescues.has(normalizedWord)) {
      if (score >= 60) throw new Error(`Boundary rescue is not deferred by evidence: ${group.word}`);
      reasonCodes.push('daily-use-review');
    }
    const flag = boundaryFlags.get(normalizedWord);
    if (flag) reasonCodes.push(flag);
    let tier: SelectionTier = score >= 61 ? 'core' : score >= 60 ? 'boundary' : 'deferred';
    if (group.review || boundaryRescues.has(normalizedWord) || flag) tier = 'boundary';
    return {
      entryId, word: group.word, normalizedWord, aliases,
      existingLearningItemIds: uniqueSorted(goldenItems.get(entryId) ?? []),
      cefr: { earliest, levels, records }, partOfSpeech,
      ngsl: ngsl ? { rank: ngsl.rank, row: ngsl.recordId, lemma: ngsl.metadata.Lemma ?? normalizedWord } : null,
      ngslSpoken: ngslSpoken ? { rank: ngslSpoken.rank, row: ngslSpoken.recordId, lemma: ngslSpoken.metadata.Lemma ?? normalizedWord } : null,
      topics: { coreInventory, threshold },
      selection: { version: CORE_WORD_SELECTION_VERSION, score, tier, reasonCodes },
    };
  }).sort((a, b) => a.normalizedWord.localeCompare(b.normalizedWord, 'en'));
  const canonical = new Set(entries.map(row => row.normalizedWord));
  for (const word of boundaryRescues) if (!canonical.has(word)) throw new Error(`Unknown boundary rescue: ${word}`);
  for (const [word, reason] of boundaryFlags) {
    if (!canonical.has(word)) throw new Error(`Unknown boundary flag: ${word}`);
    if (!/^[a-z]+(?:-[a-z]+)*$/u.test(reason)) throw new Error(`Invalid boundary reason code: ${reason}`);
  }
  const aliasOwner = new Map<string, string>();
  for (const entry of entries) for (const alias of entry.aliases) {
    const key = normalizeKey(alias);
    const owner = aliasOwner.get(key);
    if ((canonical.has(key) && key !== entry.normalizedWord) || (owner && owner !== entry.normalizedWord)) {
      throw new Error(`Alias collides with another Entry: ${alias}`);
    }
    aliasOwner.set(key, entry.normalizedWord);
  }
  const byTier = (tier: SelectionTier) => entries.filter(row => row.selection.tier === tier);
  const tiers: SelectionResult['report']['tiers'] = { core: byTier('core').length, boundary: byTier('boundary').length, deferred: byTier('deferred').length };
  const tierNames: SelectionTier[] = ['core', 'boundary', 'deferred'];
  const levels = Object.fromEntries(tierNames.map(tier => [tier, {
    A1: byTier(tier).filter(row => row.cefr.earliest === 'A1').length,
    A2: byTier(tier).filter(row => row.cefr.earliest === 'A2').length,
  }])) as SelectionResult['report']['levels'];
  const pos = Object.fromEntries(tierNames.map(tier => [tier, Object.fromEntries(uniqueSorted(byTier(tier).flatMap(row => row.partOfSpeech)).map(part => [part, byTier(tier).filter(row => row.partOfSpeech.includes(part)).length]))])) as SelectionResult['report']['pos'];
  const topics = new Map<string, { core: number; boundary: number; deferred: number; total: number }>();
  for (const row of entries) for (const topic of new Set([...row.topics.coreInventory, ...row.topics.threshold])) {
    const count = topics.get(topic) ?? { core: 0, boundary: 0, deferred: 0, total: 0 };
    count.total++;
    count[row.selection.tier]++;
    topics.set(topic, count);
  }
  const goldenWords = [...goldenByWord.keys()];
  const entryByWord = new Map(entries.map(row => [row.normalizedWord, row]));
  const goldenTiers = { retained: goldenWords.filter(word => entryByWord.has(word)).length,
    core: goldenWords.filter(word => entryByWord.get(word)?.selection.tier === 'core').length,
    boundary: goldenWords.filter(word => entryByWord.get(word)?.selection.tier === 'boundary').length,
    deferred: goldenWords.filter(word => entryByWord.get(word)?.selection.tier === 'deferred').length };
  const report: SelectionResult['report'] = {
    version: CORE_WORD_SELECTION_VERSION,
    rawA1A2Records: source.length, excludedMultiwordRecords, excludedMultiwordHeadwords: excludedMultiword.size,
    excludedCliticRecords, uniqueWordEntries: entries.length, slashHeadwordGroups: seenSlash.size,
    automaticVariantGroups: [...seenSlash].filter(word => !decisions[word].review).length,
    reviewVariantGroups: [...seenSlash].filter(word => Boolean(decisions[word].review)).length,
    aliasForms: entries.reduce((sum, row) => sum + row.aliases.length, 0),
    crossRecordVariantMerges: [...crossRecordGroups.values()].filter(headwords => headwords.size > 1).length,
    multiPosEntries: entries.filter(row => row.partOfSpeech.length > 1).length,
    tiers, levels, pos,
    ngsl: { matched: entries.filter(row => row.ngsl).length, percent: percentage(entries.filter(row => row.ngsl).length, entries.length) },
    ngslSpoken: { matched: entries.filter(row => row.ngslSpoken).length, percent: percentage(entries.filter(row => row.ngslSpoken).length, entries.length) },
    topicDistribution: [...topics].map(([topic, counts]) => ({ topic, ...counts })).sort((a, b) => b.core - a.core || a.topic.localeCompare(b.topic, 'en')),
    topicCoverageWarnings: [...topics].filter(([, counts]) => counts.total >= 5 && counts.core === 0).map(([topic]) => topic).sort(),
    coreWithoutTopicEvidence: byTier('core').filter(row => !row.topics.coreInventory.length && !row.topics.threshold.length).length,
    coreFunctionWords: byTier('core').filter(row => row.partOfSpeech.some(part => FUNCTION_POS.has(part)) || row.partOfSpeech.includes('adverb')).length,
    goldenEntries: goldenTiers,
    exceptions: { reviewVariants: entries.filter(row => row.selection.reasonCodes.some(code => code.startsWith('variant-review:'))).map(row => row.word),
      deferredA1: byTier('deferred').filter(row => row.cefr.earliest === 'A1').map(row => row.word),
      deferredFunctionWords: byTier('deferred').filter(row => row.partOfSpeech.some(part => FUNCTION_POS.has(part))).map(row => row.word) },
  };
  return { catalog: { version: CORE_WORD_SELECTION_VERSION, entries }, boundary: byTier('boundary').sort(comparePriority), report };
}
