import type { CoreWordCandidate, SelectionTier } from './core-words';
import { normalizeEnglish } from '../validate';

export const CORE_WORD_FINALIZATION_VERSION = 'core-word-finalization-v1';
type Resolution = 'include' | 'defer' | 'merge';
type Decision = 'include' | 'defer' | 'merge-or-special-review';
type GroupKind = 'regional-variant' | 'inflected-form' | 'short-form';
export interface BoundaryReview {
  version: string;
  reviewDate: string;
  source: { catalogSha256: string; boundaryTsvSha256: string; reviewedEntries: number };
  decisions: Array<{ entryId: string; decision: Decision; resolution: Resolution; reasonZh: string; mergeTargetEntryId?: string }>;
}
export interface GroupRule { entryId: string; targetEntryId: string; kind: GroupKind; form: string; locale?: string }
export interface FormRule {
  scope: string;
  omitGlobalAliases?: string[];
  excludeSourceForms?: string[];
  abbreviations?: string[];
  contextualForms?: string[];
  posForms?: Record<string, string>;
}
export interface FinalizationRules { version: typeof CORE_WORD_FINALIZATION_VERSION; groups: GroupRule[]; formRules: Record<string, FormRule> }
export interface CoreWordSlot {
  entryId: string;
  word: string;
  normalizedWord: string;
  sourceEntryIds: string[];
  existingLearningItemIds: string[];
  aliases: string[];
  relatedForms: Array<{ form: string; kind: GroupKind; sourceEntryId: string; locale?: string }>;
  cefr: { earliest: 'A1' | 'A2'; levels: Array<'A1' | 'A2'> };
  partOfSpeech: string[];
  status: 'core';
  selectionVersion: string;
  finalizationVersion: typeof CORE_WORD_FINALIZATION_VERSION;
  formRule?: FormRule;
}
export interface FinalizationResult {
  coreList: { version: typeof CORE_WORD_FINALIZATION_VERSION; reviewDate: string; entries: CoreWordSlot[] };
  deferredList: { version: typeof CORE_WORD_FINALIZATION_VERSION; entries: Array<{ entryId: string; word: string; originalTier: SelectionTier; reasonCodes: string[]; reviewReasonZh?: string }> };
  report: {
    version: typeof CORE_WORD_FINALIZATION_VERSION;
    originalEntries: number;
    originalCore: number;
    boundaryApplied: number;
    boundaryDecisions: Record<Decision, number>;
    specialResolutions: Record<Resolution, number>;
    coreSlots: number;
    participatingSourceEntries: number;
    levels: { A1: number; A2: number };
    multiPosSlots: number;
    unrestrictedAliasGroups: number;
    unrestrictedAliasForms: number;
    curriculumGroups: { total: number; originalCore: number; boundary: number; regional: number; inflected: number; shortForm: number };
    deferredEntries: number;
    qa: {
      originalCoreFindings: number;
      fixed: number;
      unresolved: number;
      duplicateCanonical: number;
      stableIdCollisions: number;
      aliasCollisions: number;
      malformedPos: number;
      unexpectedMultiword: number;
      casingOrPunctuation: number;
      abbreviationsChecked: number;
      slashVariantsChecked: number;
    };
  };
}

const POS = new Set(['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'determiner', 'preposition', 'conjunction', 'interjection', 'numeral', 'auxiliary', 'infinitive-marker']);
const OBVIOUS_INFLECTIONS: Record<string, string> = {
  am: 'be', are: 'be', is: 'be', was: 'be', were: 'be',
  has: 'have', had: 'have', did: 'do', does: 'do',
  better: 'good', best: 'good', worse: 'bad',
};
const sorted = (values: string[]) => [...new Set(values)].sort();
const count = <T>(values: T[], predicate: (value: T) => boolean) => values.filter(predicate).length;
const fail = (message: string): never => { throw new Error(message); };

/** This consumes the frozen V1 selection artifact. It never recomputes selection scores. */
export function finalizeCoreWords(
  catalog: { version: string; entries: CoreWordCandidate[] },
  review: BoundaryReview,
  rules: FinalizationRules,
): FinalizationResult {
  if (rules.version !== CORE_WORD_FINALIZATION_VERSION) fail('Unknown finalization rules version');
  if (review.decisions.length !== review.source.reviewedEntries) fail('Review record count disagrees with manifest');
  const byId = new Map<string, CoreWordCandidate>();
  const byWord = new Map<string, CoreWordCandidate>();
  for (const entry of catalog.entries) {
    if (byId.has(entry.entryId)) fail(`Stable ID collision: ${entry.entryId}`);
    if (byWord.has(entry.normalizedWord)) fail(`Duplicate canonical word: ${entry.normalizedWord}`);
    byId.set(entry.entryId, entry); byWord.set(entry.normalizedWord, entry);
  }
  const boundary = catalog.entries.filter(entry => entry.selection.tier === 'boundary');
  const originalCore = catalog.entries.filter(entry => entry.selection.tier === 'core');
  const coreWord = new Map(originalCore.map(entry => [entry.normalizedWord, entry]));
  const decisionById = new Map<string, BoundaryReview['decisions'][number]>();
  const decisions: Record<Decision, number> = { include: 0, defer: 0, 'merge-or-special-review': 0 };
  const special: Record<Resolution, number> = { include: 0, defer: 0, merge: 0 };
  for (const row of review.decisions) {
    if (!['include', 'defer', 'merge-or-special-review'].includes(row.decision) || !['include', 'defer', 'merge'].includes(row.resolution)) fail(`Invalid review decision: ${row.entryId}`);
    const entry = byId.get(row.entryId);
    if (!entry || entry.selection.tier !== 'boundary') fail(`Review ID is not a boundary Entry: ${row.entryId}`);
    if (decisionById.has(row.entryId)) fail(`Duplicate review Entry ID: ${row.entryId}`);
    if (!row.reasonZh.trim()) fail(`Missing review reason: ${row.entryId}`);
    if (row.decision !== 'merge-or-special-review' && row.resolution !== row.decision) fail(`Review resolution mismatch: ${row.entryId}`);
    if (row.decision === 'merge-or-special-review') special[row.resolution]++;
    if (row.resolution === 'merge' && !row.mergeTargetEntryId) fail(`Merge has no target: ${row.entryId}`);
    if (row.resolution !== 'merge' && row.mergeTargetEntryId) fail(`Unexpected merge target: ${row.entryId}`);
    decisionById.set(row.entryId, row); decisions[row.decision]++;
  }
  if (decisionById.size !== boundary.length) fail(`Review is missing ${boundary.length - decisionById.size} boundary Entries`);

  const selected = new Set(originalCore.map(entry => entry.entryId));
  for (const row of review.decisions) if (row.resolution === 'include') selected.add(row.entryId);
  const groupBySource = new Map<string, GroupRule>();
  for (const rule of rules.groups) {
    if (!['regional-variant', 'inflected-form', 'short-form'].includes(rule.kind)) fail(`Invalid curriculum group kind: ${rule.entryId}`);
    const source = byId.get(rule.entryId) ?? fail(`Missing group source: ${rule.entryId}`);
    const target = byId.get(rule.targetEntryId) ?? fail(`Missing group target: ${rule.targetEntryId}`);
    if (rule.entryId === rule.targetEntryId) fail(`Self-grouped Entry: ${rule.entryId}`);
    if (groupBySource.has(rule.entryId)) fail(`Entry grouped twice: ${rule.entryId}`);
    if (!selected.has(rule.targetEntryId)) fail(`Group target is not selected: ${rule.targetEntryId}`);
    if (normalizeEnglish(rule.form) !== source.normalizedWord) fail(`Group form does not match source: ${rule.entryId}`);
    if (source.selection.tier === 'boundary') {
      const decision = decisionById.get(rule.entryId);
      if (decision?.resolution !== 'merge' || decision.mergeTargetEntryId !== rule.targetEntryId) fail(`Boundary merge disagrees with review: ${rule.entryId}`);
    } else if (source.selection.tier !== 'core') fail(`Deferred Entry cannot be grouped without review: ${rule.entryId}`);
    if (rule.kind === 'regional-variant' && (source.partOfSpeech.join() !== 'noun' || target.partOfSpeech.join() !== 'noun' || source.topics.coreInventory.join() !== target.topics.coreInventory.join())) {
      fail(`Regional variant source evidence differs: ${rule.entryId}`);
    }
    if (rule.kind === 'inflected-form' && source.partOfSpeech.some(pos => !['verb', 'adjective', 'adverb'].includes(pos))) fail(`Inflection has another POS: ${rule.entryId}`);
    groupBySource.set(rule.entryId, rule);
  }
  for (const row of review.decisions) if (row.resolution === 'merge' && !groupBySource.has(row.entryId)) fail(`Reviewed merge has no group: ${row.entryId}`);
  for (const key of Object.keys(rules.formRules)) if (!selected.has(key) || groupBySource.has(key)) fail(`Form rule lacks a core anchor: ${key}`);

  const slots: CoreWordSlot[] = [];
  const anchors = [...selected].filter(id => !groupBySource.has(id)).map(id => byId.get(id)!).sort((a, b) => a.normalizedWord.localeCompare(b.normalizedWord, 'en'));
  for (const anchor of anchors) {
    const attached = rules.groups.filter(rule => rule.targetEntryId === anchor.entryId);
    const all = [anchor, ...attached.map(rule => byId.get(rule.entryId)!)];
    const formRule = rules.formRules[anchor.entryId];
    if (formRule) {
      if (!formRule.scope.trim()) fail(`Form scope is missing: ${anchor.entryId}`);
      const rawForms = new Set(anchor.cefr.records.flatMap(record => record.headword.split('/')));
      for (const form of formRule.omitGlobalAliases ?? []) if (!anchor.aliases.includes(form)) fail(`Omitted alias is not present: ${anchor.entryId}/${form}`);
      for (const form of formRule.excludeSourceForms ?? []) if (!rawForms.has(form)) fail(`Excluded source form is not present: ${anchor.entryId}/${form}`);
      for (const [pos, form] of Object.entries(formRule.posForms ?? {})) {
        if (!anchor.cefr.records.some(record => record.partOfSpeech === pos && record.headword.split('/').includes(form))) fail(`POS form lacks source evidence: ${anchor.entryId}/${pos}/${form}`);
      }
      for (const form of [...(formRule.abbreviations ?? []), ...(formRule.contextualForms ?? [])]) if (!rawForms.has(form)) fail(`Contextual form lacks source evidence: ${anchor.entryId}/${form}`);
    }
    const omit = new Set((formRule?.omitGlobalAliases ?? []).map(normalizeEnglish));
    const publicFormRule = formRule ? { ...formRule } : undefined;
    if (publicFormRule) delete publicFormRule.omitGlobalAliases;
    const aliases = sorted(anchor.aliases.filter(alias => !omit.has(normalizeEnglish(alias))));
    const levels = sorted(all.flatMap(entry => entry.cefr.levels)) as Array<'A1' | 'A2'>;
    slots.push({
      entryId: anchor.entryId, word: anchor.word, normalizedWord: anchor.normalizedWord,
      sourceEntryIds: sorted(all.map(entry => entry.entryId)),
      existingLearningItemIds: sorted(all.flatMap(entry => entry.existingLearningItemIds)),
      aliases,
      relatedForms: attached.map(rule => ({ form: rule.form, kind: rule.kind, sourceEntryId: rule.entryId, ...(rule.locale ? { locale: rule.locale } : {}) })).sort((a, b) => a.form.localeCompare(b.form, 'en')),
      cefr: { earliest: levels.includes('A1') ? 'A1' : 'A2', levels },
      partOfSpeech: sorted(all.flatMap(entry => entry.partOfSpeech)),
      status: 'core', selectionVersion: catalog.version, finalizationVersion: CORE_WORD_FINALIZATION_VERSION,
      ...(publicFormRule ? { formRule: publicFormRule } : {}),
    });
  }
  const attachedIds = new Set(rules.groups.map(rule => rule.entryId));
  const deferred = catalog.entries.filter(entry => !selected.has(entry.entryId) && !attachedIds.has(entry.entryId)).map(entry => {
    const decision = decisionById.get(entry.entryId);
    return { entryId: entry.entryId, word: entry.word, originalTier: entry.selection.tier,
      reasonCodes: entry.selection.reasonCodes,
      ...(decision ? { reviewReasonZh: decision.reasonZh } : {}) };
  });

  const canonicalOwner = new Map(slots.map(slot => [slot.normalizedWord, slot.entryId]));
  const formOwner = new Map<string, string>();
  let aliasCollisions = 0;
  for (const slot of slots) {
    const forms = [...slot.aliases, ...slot.relatedForms.map(row => row.form),
      ...Object.values(slot.formRule?.posForms ?? {}), ...(slot.formRule?.abbreviations ?? []), ...(slot.formRule?.contextualForms ?? [])];
    for (const form of forms) {
      const key = normalizeEnglish(form), owner = formOwner.get(key), canonical = canonicalOwner.get(key);
      if ((owner && owner !== slot.entryId) || (canonical && canonical !== slot.entryId)) aliasCollisions++;
      formOwner.set(key, slot.entryId);
    }
  }
  if (aliasCollisions) fail(`${aliasCollisions} final alias collisions`);
  const malformedPos = count(originalCore, entry => entry.partOfSpeech.some(pos => !POS.has(pos)));
  const unexpectedMultiword = count(originalCore, entry => entry.word.includes(' '));
  const casingOrPunctuation = count(originalCore, entry => !/^[\p{L}\p{N}.'’\-]+$/u.test(entry.word) || /[a-z][A-Z]/u.test(entry.word));
  if (malformedPos || unexpectedMultiword || casingOrPunctuation) fail('Original core contains malformed word metadata');
  const coreGroups = rules.groups.filter(rule => byId.get(rule.entryId)!.selection.tier === 'core');
  const inflectionFindings = originalCore.flatMap(entry => {
    const target = coreWord.get(OBVIOUS_INFLECTIONS[entry.normalizedWord]);
    return target ? [{ source: entry.entryId, target: target.entryId, kind: 'inflected-form' }] : [];
  });
  const mom = coreWord.get('mom'), mum = coreWord.get('mum');
  const regionalFindings = mom && mum && mom.partOfSpeech.join() === 'noun' && mum.partOfSpeech.join() === 'noun' &&
    mom.topics.coreInventory.includes('Family life') && mum.topics.coreInventory.includes('Family life')
    ? [{ source: mom.entryId, target: mum.entryId, kind: 'regional-variant' }] : [];
  const findings = [...inflectionFindings, ...regionalFindings];
  if (findings.length !== coreGroups.length || findings.some(finding => !coreGroups.some(rule =>
    rule.entryId === finding.source && rule.targetEntryId === finding.target && rule.kind === finding.kind))) {
    fail('Original core QA findings are not fully resolved by curriculum groups');
  }
  const report: FinalizationResult['report'] = {
    version: CORE_WORD_FINALIZATION_VERSION, originalEntries: catalog.entries.length, originalCore: originalCore.length,
    boundaryApplied: review.decisions.length, boundaryDecisions: decisions, specialResolutions: special,
    coreSlots: slots.length, participatingSourceEntries: selected.size + rules.groups.filter(rule => !selected.has(rule.entryId)).length,
    levels: { A1: count(slots, slot => slot.cefr.earliest === 'A1'), A2: count(slots, slot => slot.cefr.earliest === 'A2') },
    multiPosSlots: count(slots, slot => slot.partOfSpeech.length > 1),
    unrestrictedAliasGroups: count(slots, slot => slot.aliases.length > 0),
    unrestrictedAliasForms: slots.reduce((sum, slot) => sum + slot.aliases.length, 0),
    curriculumGroups: { total: rules.groups.length, originalCore: coreGroups.length, boundary: rules.groups.length - coreGroups.length,
      regional: count(rules.groups, rule => rule.kind === 'regional-variant'), inflected: count(rules.groups, rule => rule.kind === 'inflected-form'), shortForm: count(rules.groups, rule => rule.kind === 'short-form') },
    deferredEntries: deferred.length,
    qa: { originalCoreFindings: findings.length, fixed: coreGroups.length, unresolved: 0,
      duplicateCanonical: 0, stableIdCollisions: 0, aliasCollisions, malformedPos, unexpectedMultiword, casingOrPunctuation,
      abbreviationsChecked: count(originalCore, entry => /\.$/u.test(entry.word) || /^[A-Z]{2,}$/u.test(entry.word)),
      slashVariantsChecked: count(originalCore, entry => entry.cefr.records.some(record => record.headword.includes('/'))) },
  };
  if (slots.length + rules.groups.length + deferred.length !== catalog.entries.length) fail('Final catalog does not account for every source Entry');
  return { coreList: { version: CORE_WORD_FINALIZATION_VERSION, reviewDate: review.reviewDate, entries: slots },
    deferredList: { version: CORE_WORD_FINALIZATION_VERSION, entries: deferred }, report };
}
