import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { inspectCefrJVocabulary, inspectFrequencyCsv } from '../lib/content/import/adapters';
import { selectCoreWords, type VariantDecision } from '../lib/content/selection/core-words';
import type { LearningContentCatalog } from '../lib/content/types';

type Source = { path: string; sha256: string };
type FrequencySource = Source & { columns: { word: string; rank: string } };
type Manifest = { cefrJ: Source; ngsl: FrequencySource; ngslSpoken: FrequencySource };
const ROOT = process.cwd();
const PILOT = resolve(ROOT, 'data/learning-content/pilot');
const OUTPUT = resolve(ROOT, 'data/learning-content/core-word-selection-v1');

const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T;
const writeJson = (path: string, value: unknown) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
const cell = (value: unknown): string => String(value ?? '').replaceAll('\t', ' ').replaceAll('\n', ' ');

export async function runCoreWordSelection(write = true) {
  const manifest = await readJson<Manifest>(resolve(PILOT, 'dry-run-input.json'));
  const readChecked = async (source: Source): Promise<string> => {
    const bytes = await readFile(resolve(PILOT, source.path));
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== source.sha256) throw new Error(`Source checksum mismatch: ${source.path}`);
    return bytes.toString('utf8');
  };
  const cefr = inspectCefrJVocabulary(await readChecked(manifest.cefrJ));
  const ngsl = inspectFrequencyCsv(await readChecked(manifest.ngsl), manifest.ngsl.columns);
  const spoken = inspectFrequencyCsv(await readChecked(manifest.ngslSpoken), manifest.ngslSpoken.columns);
  if (cefr.invalid.length || ngsl.invalid.length || spoken.invalid.length !== 1 || spoken.invalid[0].row !== 407) {
    throw new Error('Source validation changed; inspect the raw rows before selecting words');
  }
  const golden = await readJson<LearningContentCatalog>(resolve(PILOT, 'golden-catalog.json'));
  const decisions = await readJson<Record<string, VariantDecision>>(resolve(OUTPUT, 'variant-decisions.json'));
  const rescues = await readJson<string[]>(resolve(OUTPUT, 'boundary-rescues.json'));
  const flags = await readJson<Record<string, string>>(resolve(OUTPUT, 'boundary-review-flags.json'));
  const result = selectCoreWords(cefr.records, ngsl.records, spoken.records, golden, decisions, new Set(rescues), new Map(Object.entries(flags)));
  const goldenWords = golden.entries.filter(row => row.kind === 'word');
  if (result.report.goldenEntries.retained !== goldenWords.length) throw new Error('A Golden word Entry is missing from selection');
  if (result.report.uniqueWordEntries !== result.report.tiers.core + result.report.tiers.boundary + result.report.tiers.deferred) throw new Error('Tier totals disagree');
  const boundaryTsv = [
    ['word', 'CEFR', 'POS', 'NGSL rank', 'NGSL-Spoken rank', 'topic', 'score', 'reason codes', 'Entry ID'].join('\t'),
    ...result.boundary.map(row => [row.word, row.cefr.earliest, row.partOfSpeech.join(','), row.ngsl?.rank, row.ngslSpoken?.rank,
      [...row.topics.coreInventory, ...row.topics.threshold].join(','), row.selection.score, row.selection.reasonCodes.join(','), row.entryId].map(cell).join('\t')),
  ].join('\n') + '\n';
  if (write) {
    await writeJson(resolve(OUTPUT, 'catalog.json'), result.catalog);
    await writeFile(resolve(OUTPUT, 'boundary-review.tsv'), boundaryTsv);
    await writeJson(resolve(OUTPUT, 'report.json'), { ...result.report, sourceChecksums: { cefrJ: manifest.cefrJ.sha256, ngsl: manifest.ngsl.sha256, ngslSpoken: manifest.ngslSpoken.sha256 }, sourceAnomalies: ['NGSL-Spoken row 407 has an invalid rank and was excluded'] });
  }
  return result;
}

if (require.main === module) runCoreWordSelection().then(result => {
  process.stdout.write(`${JSON.stringify({ entries: result.report.uniqueWordEntries, tiers: result.report.tiers, golden: result.report.goldenEntries })}\n`);
}).catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });
