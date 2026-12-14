import type { CefrCandidate, FrequencyEvidence, IpaCandidate } from './adapters';

type Metric = { count: number; percent: number };
type RankDistribution = { min: number; p25: number; median: number; p75: number; p90: number; max: number };
type MatchMetric = { available: boolean; matched: Metric | null; unmatched: Metric | null; sourceRecords: number | null; matchedRankDistribution: RankDistribution | null };
export type InvalidSourceRow = { source: 'cefr-j' | 'ngsl' | 'ngsl-spoken'; row: number; reason: string };
export interface DryRunReport {
  scope: 'CEFR-J A1/A2 metadata only';
  rawRecords: number;
  normalizedCandidates: number;
  a1: Metric;
  a2: Metric;
  word: Metric;
  multiWord: Metric;
  partOfSpeech: Record<string, number>;
  ngsl: MatchMetric;
  ngslSpoken: MatchMetric;
  britfone: Omit<MatchMetric, 'sourceRecords' | 'matchedRankDistribution'> & { multiplePronunciations: Metric };
  duplicateCandidates: Metric;
  ambiguousHeadwords: Metric;
  crossLevelSamePos: Metric;
  normalizationConflicts: Metric;
  slashVariantHeadwords: Metric;
  invalidRecords: number;
  sourceEvidenceAnomalies: number;
  metadataValidationFailures: number;
  exceptions: {
    duplicate: string[];
    ambiguous: string[];
    crossLevel: string[];
    normalization: string[];
    slashVariant: string[];
    missingNgsl: string[];
    missingNgslSpoken: string[];
    missingBritfone: string[];
    invalid: string[];
  };
}

const metric = (count: number, total: number): Metric => ({ count, percent: total ? Math.round(count * 10000 / total) / 100 : 0 });
const sample = (values: string[], limit = 30): string[] => [...new Set(values)].sort().slice(0, limit);
const rankDistribution = (values: number[]): RankDistribution | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (quantile: number) => sorted[Math.floor((sorted.length - 1) * quantile)];
  return { min: sorted[0], p25: at(0.25), median: at(0.5), p75: at(0.75), p90: at(0.9), max: sorted[sorted.length - 1] };
};
const group = (values: CefrCandidate[], key: (row: CefrCandidate) => string) => {
  const groups = new Map<string, CefrCandidate[]>();
  for (const value of values) groups.set(key(value), [...(groups.get(key(value)) ?? []), value]);
  return groups;
};

/** A metadata audit: no Chinese meanings, stable content IDs or publishable catalog are generated. */
export function dryRunA1A2(
  all: CefrCandidate[],
  sources: { ngsl?: FrequencyEvidence[]; ngslSpoken?: FrequencyEvidence[]; britfone?: IpaCandidate[] },
  invalidRows: InvalidSourceRow[] = [],
): DryRunReport {
  const rows = all.filter(row => row.cefrLevel === 'A1' || row.cefrLevel === 'A2');
  const byCandidate = group(rows, row => `${row.normalizedText}|${row.partOfSpeech}|${row.cefrLevel}`);
  const candidates = [...byCandidate.values()].map(group => group[0]);
  const total = candidates.length;
  const multiWord = candidates.filter(row => row.headword.includes(' '));
  const pos = Object.fromEntries([...new Set(candidates.map(row => row.partOfSpeech))].sort().map(name => [name, candidates.filter(row => row.partOfSpeech === name).length]));
  const byHeadword = group(candidates, row => row.normalizedText);
  const byHeadwordPos = group(candidates, row => `${row.normalizedText}|${row.partOfSpeech}`);
  const ambiguous = [...byHeadword].filter(([, matches]) => new Set(matches.map(row => row.partOfSpeech)).size > 1);
  const crossLevel = [...byHeadwordPos].filter(([, matches]) => new Set(matches.map(row => row.cefrLevel)).size > 1);
  const normalization = [...byHeadword].filter(([, matches]) => new Set(matches.map(row => row.headword)).size > 1);
  const invalid = candidates.filter(row => !row.normalizedText || !row.recordId || !row.partOfSpeech || !row.cefrLevel);
  const match = (records: FrequencyEvidence[] | undefined): MatchMetric & { missing: CefrCandidate[] } => {
    if (!records) return { available: false, matched: null, unmatched: null, sourceRecords: null, matchedRankDistribution: null, missing: [] };
    const byText = new Map(records.map(row => [row.normalizedText, row.rank]));
    const missing = candidates.filter(row => !byText.has(row.normalizedText));
    const ranks = candidates.flatMap(row => {
      const rank = byText.get(row.normalizedText);
      return rank === undefined ? [] : [rank];
    });
    return { available: true, matched: metric(total - missing.length, total), unmatched: metric(missing.length, total), sourceRecords: records.length, matchedRankDistribution: rankDistribution(ranks), missing };
  };
  const ngsl = match(sources.ngsl), spoken = match(sources.ngslSpoken);
  const ipaByText = new Map<string, IpaCandidate[]>();
  for (const record of sources.britfone ?? []) ipaByText.set(record.normalizedText, [...(ipaByText.get(record.normalizedText) ?? []), record]);
  const missingIpa = sources.britfone ? candidates.filter(row => !ipaByText.has(row.normalizedText)) : [];
  const multiple = sources.britfone ? candidates.filter(row => (ipaByText.get(row.normalizedText)?.length ?? 0) > 1) : [];
  const evidenceAnomalies = invalidRows.filter(row => row.source !== 'cefr-j').length
    + candidates.filter(row => !row.recordId || !row.metadata.headword || !row.metadata.CEFR).length
    + (sources.ngsl?.filter(row => !row.recordId).length ?? 0)
    + (sources.ngslSpoken?.filter(row => !row.recordId).length ?? 0)
    + (sources.britfone?.filter(row => !row.recordId).length ?? 0);
  return {
    scope: 'CEFR-J A1/A2 metadata only', rawRecords: rows.length, normalizedCandidates: total,
    a1: metric(candidates.filter(row => row.cefrLevel === 'A1').length, total),
    a2: metric(candidates.filter(row => row.cefrLevel === 'A2').length, total),
    word: metric(total - multiWord.length, total), multiWord: metric(multiWord.length, total), partOfSpeech: pos,
    ngsl: { available: ngsl.available, matched: ngsl.matched, unmatched: ngsl.unmatched, sourceRecords: ngsl.sourceRecords, matchedRankDistribution: ngsl.matchedRankDistribution },
    ngslSpoken: { available: spoken.available, matched: spoken.matched, unmatched: spoken.unmatched, sourceRecords: spoken.sourceRecords, matchedRankDistribution: spoken.matchedRankDistribution },
    britfone: {
      available: Boolean(sources.britfone),
      matched: sources.britfone ? metric(total - missingIpa.length, total) : null,
      unmatched: sources.britfone ? metric(missingIpa.length, total) : null,
      multiplePronunciations: metric(multiple.length, total),
    },
    duplicateCandidates: metric(rows.length - total, rows.length),
    ambiguousHeadwords: metric(ambiguous.length, byHeadword.size),
    crossLevelSamePos: metric(crossLevel.length, byHeadwordPos.size),
    normalizationConflicts: metric(normalization.length, byHeadword.size),
    slashVariantHeadwords: metric(candidates.filter(row => row.headword.includes('/')).length, total),
    invalidRecords: invalidRows.length, sourceEvidenceAnomalies: evidenceAnomalies,
    metadataValidationFailures: invalid.length + invalidRows.filter(row => row.source === 'cefr-j').length,
    exceptions: {
      duplicate: sample([...byCandidate].filter(([, matches]) => matches.length > 1).map(([key]) => key)),
      ambiguous: sample(ambiguous.map(([key]) => key)), crossLevel: sample(crossLevel.map(([key]) => key)),
      normalization: sample(normalization.map(([key]) => key)),
      slashVariant: sample(candidates.filter(row => row.headword.includes('/')).map(row => row.headword)),
      missingNgsl: sample(ngsl.missing?.map(row => row.headword) ?? []),
      missingNgslSpoken: sample(spoken.missing?.map(row => row.headword) ?? []),
      missingBritfone: sample(missingIpa.map(row => row.headword)),
      invalid: invalidRows.slice(0, 30).map(row => `${row.source} row ${row.row}: ${row.reason}`),
    },
  };
}
