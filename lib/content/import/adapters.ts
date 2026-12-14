import type { CefrLevel, PartOfSpeech } from '../types';
import { normalizeEnglish } from '../validate';
import { parseDelimited } from './parse';

export interface CefrCandidate { headword: string; normalizedText: string; partOfSpeech: PartOfSpeech; cefrLevel: CefrLevel; recordId: string; metadata: Record<string, string> }
export interface FrequencyEvidence { normalizedText: string; rank: number; recordId: string; metadata: Record<string, string> }
export interface IpaCandidate { normalizedText: string; variant: number; rawIpa: string; recordId: string }
export interface SentenceCandidate { englishId: string; chineseId: string; english: string; chinese: string }

const POS_ALIASES: Record<string, PartOfSpeech> = {
  noun: 'noun', n: 'noun', verb: 'verb', v: 'verb', adjective: 'adjective', adj: 'adjective',
  adverb: 'adverb', adv: 'adverb', pronoun: 'pronoun', pron: 'pronoun', determiner: 'determiner',
  det: 'determiner', article: 'determiner', preposition: 'preposition', prep: 'preposition',
  conjunction: 'conjunction', conj: 'conjunction', interjection: 'interjection', int: 'interjection',
  numeral: 'numeral', number: 'numeral', auxiliary: 'auxiliary', modal: 'auxiliary',
  'modal auxiliary': 'auxiliary', 'be-verb': 'verb', 'do-verb': 'verb', 'have-verb': 'verb',
  'infinitive-to': 'infinitive-marker',
};
export function normalizePartOfSpeech(value: string): PartOfSpeech {
  const normalized = POS_ALIASES[value.trim().toLowerCase()];
  if (!normalized) throw new Error(`Unsupported part of speech: ${value}`);
  return normalized;
}

/** CEFR-J Wordlist uses headword,pos,CEFR and optional inventory columns. */
function adaptCefrJRow(row: Record<string, string>, index: number): CefrCandidate {
  if (!row.headword?.trim() || !row.pos?.trim() || !row.CEFR?.trim()) throw new Error(`CEFR-J row ${index + 2}: required field missing`);
  if (!['A1', 'A2', 'B1', 'B2'].includes(row.CEFR)) throw new Error(`CEFR-J row ${index + 2}: unsupported level ${row.CEFR}`);
  return {
    headword: row.headword.trim(), normalizedText: normalizeEnglish(row.headword),
    partOfSpeech: normalizePartOfSpeech(row.pos), cefrLevel: row.CEFR as CefrLevel,
    recordId: row.sourceRow || String(index + 2), metadata: row,
  };
}
export function parseCefrJVocabulary(csv: string): CefrCandidate[] {
  return parseDelimited(csv, ',').map(adaptCefrJRow);
}

/** Dry run retains field-level failures instead of aborting at the first bad row. */
export function inspectCefrJVocabulary(csv: string): { records: CefrCandidate[]; invalid: Array<{ row: number; reason: string }> } {
  const records: CefrCandidate[] = [];
  const invalid: Array<{ row: number; reason: string }> = [];
  parseDelimited(csv, ',').forEach((row, index) => {
    try { records.push(adaptCefrJRow(row, index)); }
    catch (error) { invalid.push({ row: index + 2, reason: error instanceof Error ? error.message : String(error) }); }
  });
  return { records, invalid };
}

/** The two frequency lists only yield evidence; column mapping is explicit per snapshot. */
function adaptFrequencyRow(row: Record<string, string>, index: number, columns: { word: string; rank: string }): FrequencyEvidence {
  const word = row[columns.word]?.trim();
  const rank = Number(row[columns.rank]);
  if (!word || !Number.isInteger(rank) || rank < 1) throw new Error(`Frequency row ${index + 2}: invalid word or rank`);
  return { normalizedText: normalizeEnglish(word), rank, recordId: row.sourceRow || String(index + 2), metadata: row };
}
export function parseFrequencyCsv(csv: string, columns: { word: string; rank: string }): FrequencyEvidence[] {
  return parseDelimited(csv, ',').map((row, index) => adaptFrequencyRow(row, index, columns));
}

/** Preserve malformed source rows in the audit instead of inventing ranks. */
export function inspectFrequencyCsv(csv: string, columns: { word: string; rank: string }) {
  const records: FrequencyEvidence[] = [];
  const invalid: Array<{ row: number; reason: string }> = [];
  parseDelimited(csv, ',').forEach((row, index) => {
    try { records.push(adaptFrequencyRow(row, index, columns)); }
    catch (error) { invalid.push({ row: index + 2, reason: error instanceof Error ? error.message : String(error) }); }
  });
  return { records, invalid };
}

/** Britfone 3.0.1 main CSV: WORD, space-separated raw IPA; pilot extracts add sourceRow. */
export function parseBritfone(text: string): IpaCandidate[] {
  return text.replace(/^\uFEFF/u, '').split(/\r?\n/u).flatMap((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return [];
    const match = /^([^,]+),\s*([^,]+?)(?:,\s*(\d+))?$/u.exec(trimmed);
    if (!match) throw new Error(`Britfone line ${index + 1}: missing IPA`);
    const alternative = /^(.*)\((\d+)\)$/u.exec(match[1]);
    const word = (alternative?.[1] ?? match[1]).replaceAll('_', ' ');
    const variant = alternative ? Number(alternative[2]) : 1;
    if (!word || variant < 1) throw new Error(`Britfone line ${index + 1}: invalid variant`);
    return [{ normalizedText: normalizeEnglish(word), variant, rawIpa: match[2].trim(), recordId: match[3] || String(index + 1) }];
  });
}

/** Tatoeba export: sentences.tsv (id, lang, text) and links.tsv (id, translation id). */
export function parseTatoeba(sentencesTsv: string, linksTsv: string): SentenceCandidate[] {
  const sentences = new Map<string, { lang: string; text: string }>();
  for (const [id, lang, ...parts] of sentencesTsv.replace(/^\uFEFF/u, '').split(/\r?\n/u).filter(Boolean).map(line => line.split('\t'))) {
    if (!id || !lang || !parts.length) throw new Error('Malformed Tatoeba sentence row');
    if (sentences.has(id)) throw new Error(`Duplicate Tatoeba sentence ID: ${id}`);
    sentences.set(id, { lang, text: parts.join('\t') });
  }
  const result: SentenceCandidate[] = [];
  const seen = new Set<string>();
  for (const line of linksTsv.replace(/^\uFEFF/u, '').split(/\r?\n/u).filter(Boolean)) {
    const [first, second, ...extra] = line.split('\t');
    if (!first || !second || extra.length) throw new Error('Malformed Tatoeba link row');
    const a = sentences.get(first), b = sentences.get(second);
    const english = a?.lang === 'eng' && b?.lang === 'cmn' ? [first, a, second, b] as const
      : b?.lang === 'eng' && a?.lang === 'cmn' ? [second, b, first, a] as const : undefined;
    if (english && !seen.has(`${english[0]}:${english[2]}`)) {
      result.push({ englishId: english[0], english: english[1].text, chineseId: english[2], chinese: english[3].text });
      seen.add(`${english[0]}:${english[2]}`);
    }
  }
  return result;
}
