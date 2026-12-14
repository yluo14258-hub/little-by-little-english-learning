import { CONTENT_SCHEMA_VERSION, type LearningContentCatalog } from './types';

const KINDS = new Set(['word', 'phrase', 'expression']);
const STATES = new Set(['draft', 'reviewed', 'published', 'retired']);
const LEVELS = new Set(['A1', 'A2', 'B1', 'B2']);
const POS = new Set(['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'determiner', 'preposition', 'conjunction', 'interjection', 'numeral', 'auxiliary', 'infinitive-marker']);
const SOURCES = new Set(['project', 'cefr-j', 'ngsl', 'ngsl-spoken', 'britfone', 'tatoeba']);
const PRONUNCIATION_USAGES = new Set(['primary', 'alternate', 'weak', 'inflected']);
const ID = /^(ent|itm|ex|ev)_[a-z0-9][a-z0-9-]*$/;
export const normalizeEnglish = (text: string) => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const present = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** Small, actionable checks before accepting a local catalog or import output. */
export function validateContent(catalog: LearningContentCatalog): string[] {
  const issues: string[] = [];
  if (catalog.schemaVersion !== CONTENT_SCHEMA_VERSION) issues.push(`Unsupported schemaVersion: ${catalog.schemaVersion}`);
  if (!present(catalog.contentVersion)) issues.push('contentVersion is required');
  const ids = new Set<string>();
  const checkId = (id: string, prefix: string) => {
    if (!present(id) || !ID.test(id) || !id.startsWith(`${prefix}_`)) issues.push(`Invalid ${prefix} ID: ${id}`);
    if (ids.has(id)) issues.push(`Duplicate ID: ${id}`);
    ids.add(id);
  };
  const entryById = new Map(catalog.entries.map(entry => [entry.id, entry]));
  const itemById = new Map(catalog.items.map(item => [item.id, item]));
  const exampleById = new Map(catalog.examples.map(example => [example.id, example]));
  const senses = new Set<string>();
  for (const entry of catalog.entries) {
    checkId(entry.id, 'ent');
    if (!KINDS.has(entry.kind)) issues.push(`${entry.id}: invalid kind`);
    if (!STATES.has(entry.status)) issues.push(`${entry.id}: invalid status`);
    if (!present(entry.text) || entry.normalizedText !== normalizeEnglish(entry.text)) issues.push(`${entry.id}: invalid text/normalizedText`);
    if (entry.pronunciation) {
      const variants = new Set<number>();
      for (const variant of entry.pronunciation.rawVariants) {
        if (!Number.isInteger(variant.variant) || variant.variant < 1 || !present(variant.ipa) || variants.has(variant.variant)) issues.push(`${entry.id}: invalid pronunciation variant`);
        if (variant.usage !== undefined && !PRONUNCIATION_USAGES.has(variant.usage)) issues.push(`${entry.id}: invalid pronunciation usage`);
        if (variant.context !== undefined && !present(variant.context)) issues.push(`${entry.id}: empty pronunciation context`);
        variants.add(variant.variant);
      }
      if (entry.pronunciation.displayIpa !== undefined && !present(entry.pronunciation.displayIpa)) issues.push(`${entry.id}: empty display IPA`);
      if (entry.pronunciation.displaySourceVariant !== undefined &&
          !entry.pronunciation.rawVariants.some(variant => variant.variant === entry.pronunciation?.displaySourceVariant)) {
        issues.push(`${entry.id}: display IPA source variant does not exist`);
      }
    }
  }
  for (const item of catalog.items) {
    checkId(item.id, 'itm');
    const entry = entryById.get(item.entryId);
    if (!entry) issues.push(`${item.id}: missing entry ${item.entryId}`);
    if (!present(item.senseKey)) issues.push(`${item.id}: senseKey is required`);
    const sense = `${item.entryId}:${item.senseKey}`;
    if (senses.has(sense)) issues.push(`${item.id}: duplicate senseKey for entry`);
    senses.add(sense);
    if (!LEVELS.has(item.cefrLevel)) issues.push(`${item.id}: invalid CEFR level`);
    if (item.partOfSpeech !== undefined && !POS.has(item.partOfSpeech)) issues.push(`${item.id}: invalid part of speech`);
    if (entry?.kind === 'word' && !item.partOfSpeech) issues.push(`${item.id}: word sense needs part of speech`);
    if (!present(item.meaning?.primaryZh) || item.meaning.additionalZh?.some(value => !present(value))) issues.push(`${item.id}: invalid Chinese meaning`);
    if (!Number.isFinite(item.priorityScore) || item.priorityScore < 0 || item.priorityScore > 100) issues.push(`${item.id}: priorityScore must be 0–100`);
    if (!STATES.has(item.status)) issues.push(`${item.id}: invalid status`);
    if (item.status === 'published' && entry?.status !== 'published') issues.push(`${item.id}: published item needs published entry`);
  }
  for (const example of catalog.examples) {
    checkId(example.id, 'ex');
    const item = itemById.get(example.learningItemId);
    if (!item) issues.push(`${example.id}: missing item ${example.learningItemId}`);
    if (!present(example.english) || !present(example.chinese)) issues.push(`${example.id}: English and Chinese are required`);
    if (!STATES.has(example.status)) issues.push(`${example.id}: invalid status`);
    if (example.status === 'published' && item?.status !== 'published') issues.push(`${example.id}: published example needs published item`);
    if (example.origin.source === 'tatoeba' && (!present(example.origin.externalSentenceId) || !present(example.origin.externalTranslationId))) issues.push(`${example.id}: Tatoeba IDs are required`);
    if (example.origin.translationAdaptedByProject !== undefined && (example.origin.source !== 'tatoeba' || example.origin.translationAdaptedByProject !== true)) issues.push(`${example.id}: invalid translation adaptation marker`);
    if (!['project', 'tatoeba'].includes(example.origin.source)) issues.push(`${example.id}: invalid origin`);
  }
  const supportedTargets = { entry: entryById, item: itemById, example: exampleById } as const;
  const evidenced = new Set<string>();
  for (const evidence of catalog.evidence) {
    checkId(evidence.id, 'ev');
    if (!SOURCES.has(evidence.source) || !present(evidence.sourceVersion) || !present(evidence.recordId)) issues.push(`${evidence.id}: incomplete source record`);
    const target = supportedTargets[evidence.target.kind as keyof typeof supportedTargets];
    if (!target?.has(evidence.target.id)) issues.push(`${evidence.id}: broken target ${evidence.target.id}`);
    evidenced.add(`${evidence.target.kind}:${evidence.target.id}`);
  }
  for (const entry of catalog.entries) if (!evidenced.has(`entry:${entry.id}`)) issues.push(`${entry.id}: source evidence required`);
  for (const item of catalog.items) if (!evidenced.has(`item:${item.id}`)) issues.push(`${item.id}: source evidence required`);
  for (const example of catalog.examples) if (!evidenced.has(`example:${example.id}`)) issues.push(`${example.id}: source evidence required`);
  return issues;
}

export function assertValidContent(catalog: LearningContentCatalog): void {
  const issues = validateContent(catalog);
  if (issues.length) throw new Error(`Invalid learning content:\n${issues.join('\n')}`);
}
