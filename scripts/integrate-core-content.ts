import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { inspectCefrJVocabulary, inspectFrequencyCsv, parseBritfone } from '../lib/content/import/adapters';
import { integrateCoreContent, type ExampleCandidatePool } from '../lib/content/import/core-integration';
import type { CoreWordCandidate } from '../lib/content/selection/core-words';
import type { CoreWordSlot } from '../lib/content/selection/finalize-core-words';
import type { LearningContentCatalog } from '../lib/content/types';

type Source = { path: string; sha256: string };
type Frequency = Source & { columns: { word: string; rank: string } };
type DryRunInput = { cefrJ: Source; ngsl: Frequency; ngslSpoken: Frequency; britfone: Source };
type SourceManifest = { sources: { cefrJ: { version: string }; ngsl: { version: string }; ngslSpoken: { version: string };
  britfone: { version: string }; tatoeba: { snapshotDateUtc: string; englishSha256: string; mandarinSha256: string; linksSha256: string } } };
const ROOT = process.cwd();
const PILOT = resolve(ROOT, 'data/learning-content/pilot');
const OUTPUT = resolve(ROOT, 'data/learning-content/core-word-selection-v1');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T;
const writeJson = (path: string, value: unknown) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`);

/** Loads pinned bytes without choosing or changing any curriculum slot. */
export async function loadCoreContentInputs() {
  const input = await readJson<DryRunInput>(resolve(PILOT, 'dry-run-input.json'));
  const manifest = await readJson<SourceManifest>(resolve(PILOT, 'source-manifest.json'));
  const readChecked = async (source: Source) => {
    const bytes = await readFile(resolve(PILOT, source.path));
    if (digest(bytes) !== source.sha256) throw new Error(`Source SHA-256 mismatch: ${source.path}`);
    return bytes.toString('utf8');
  };
  const coreBytes = await readFile(resolve(OUTPUT, 'core-word-list-v1.json'));
  const core = JSON.parse(coreBytes.toString('utf8')) as { entries: CoreWordSlot[] };
  const selected = await readJson<{ entries: CoreWordCandidate[] }>(resolve(OUTPUT, 'catalog.json'));
  const pool = await readJson<ExampleCandidatePool>(resolve(OUTPUT, 'example-candidate-pool-v1.json'));
  const goldenBytes = await readFile(resolve(PILOT, 'golden-catalog.json'));
  const golden = JSON.parse(goldenBytes.toString('utf8')) as LearningContentCatalog;
  if (pool.inputSha256.coreList !== digest(coreBytes) || pool.snapshotDate !== manifest.sources.tatoeba.snapshotDateUtc ||
    pool.inputSha256.english !== manifest.sources.tatoeba.englishSha256 ||
    pool.inputSha256.mandarin !== manifest.sources.tatoeba.mandarinSha256 ||
    pool.inputSha256.links !== manifest.sources.tatoeba.linksSha256) throw new Error('Tatoeba pool provenance mismatch');
  const cefr = inspectCefrJVocabulary(await readChecked(input.cefrJ));
  const ngsl = inspectFrequencyCsv(await readChecked(input.ngsl), input.ngsl.columns);
  const spoken = inspectFrequencyCsv(await readChecked(input.ngslSpoken), input.ngslSpoken.columns);
  const britfone = parseBritfone(await readChecked(input.britfone));
  if (cefr.invalid.length || ngsl.invalid.length || spoken.invalid.length !== 1 || spoken.invalid[0].row !== 407) {
    throw new Error('Pinned source validation changed; inspect source anomalies');
  }
  const sources = {
    cefrJ: { version: manifest.sources.cefrJ.version, records: cefr.records },
    ngsl: { version: manifest.sources.ngsl.version, records: ngsl.records },
    ngslSpoken: { version: manifest.sources.ngslSpoken.version, records: spoken.records },
    britfone: { version: manifest.sources.britfone.version, records: britfone },
  };
  return { core, selected, pool, golden, sources, coreBytes, goldenBytes, input };
}

/** Uses pinned local source bytes and the already-finalized 2,081-slot list; no course selection occurs here. */
export async function runCoreContentIntegration(write = true) {
  const { core, selected, pool, golden, sources, coreBytes, goldenBytes, input } = await loadCoreContentInputs();
  const result = integrateCoreContent(core.entries, selected.entries, sources, pool, golden);
  const report = { ...result.report, sourceAnomalies: [
    { source: 'ngsl-spoken', reason: 'Pinned source row 407 (TRUE) has #N/A Rank, SFI and U; no values inferred' },
    ...result.report.sourceAnomalies,
  ], inputSha256: { coreList: digest(coreBytes), goldenCatalog: digest(goldenBytes),
    cefrJ: input.cefrJ.sha256, ngsl: input.ngsl.sha256, ngslSpoken: input.ngslSpoken.sha256,
    britfone: input.britfone.sha256, tatoebaPool: digest(await readFile(resolve(OUTPUT, 'example-candidate-pool-v1.json'))) } };
  if (write) {
    await writeJson(resolve(OUTPUT, 'core-content-catalog-v1.json'), result.catalog);
    await writeJson(resolve(OUTPUT, 'core-source-evidence-v1.json'), result.evidence);
    await writeJson(resolve(OUTPUT, 'learning-item-skeletons-v1.json'), result.skeletons);
    await writeJson(resolve(OUTPUT, 'integration-report-v1.json'), report);
  }
  return { ...result, report };
}

if (require.main === module) runCoreContentIntegration().then(result => {
  process.stdout.write(`${JSON.stringify({ slots: result.report.coreSlots.count, skeletons: result.report.learningItemSkeletons.count,
    candidates: result.report.tatoeba.candidatePairs })}\n`);
}).catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });
