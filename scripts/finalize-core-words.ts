import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { CoreWordCandidate } from '../lib/content/selection/core-words';
import { finalizeCoreWords, type BoundaryReview, type FinalizationRules } from '../lib/content/selection/finalize-core-words';

const FOLDER = resolve(process.cwd(), 'data/learning-content/core-word-selection-v1');
const readBytes = (name: string) => readFile(resolve(FOLDER, name));
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const readJson = async <T>(name: string): Promise<T> => JSON.parse((await readBytes(name)).toString('utf8')) as T;
const writeJson = (name: string, value: unknown) => writeFile(resolve(FOLDER, name), `${JSON.stringify(value, null, 2)}\n`);

export async function runCoreWordFinalization(write = true) {
  const catalogBytes = await readBytes('catalog.json');
  const boundaryBytes = await readBytes('boundary-review.tsv');
  const catalog = JSON.parse(catalogBytes.toString('utf8')) as { version: string; entries: CoreWordCandidate[] };
  const review = await readJson<BoundaryReview>('boundary-decisions.json');
  const rules = await readJson<FinalizationRules>('finalization-rules.json');
  if (digest(catalogBytes) !== review.source.catalogSha256) throw new Error('Selection catalog changed since boundary review');
  if (digest(boundaryBytes) !== review.source.boundaryTsvSha256) throw new Error('Boundary review TSV changed since human review');
  const result = finalizeCoreWords(catalog, review, rules);
  if (write) {
    await writeJson('core-word-list-v1.json', result.coreList);
    await writeJson('deferred-list-v1.json', result.deferredList);
    await writeJson('finalization-report.json', { ...result.report, reviewDate: review.reviewDate,
      inputSha256: { catalog: digest(catalogBytes), boundaryReviewTsv: digest(boundaryBytes), boundaryDecisions: digest(await readBytes('boundary-decisions.json')) } });
  }
  return result;
}

if (require.main === module) runCoreWordFinalization().then(result => {
  process.stdout.write(`${JSON.stringify({ core: result.report.coreSlots, deferred: result.report.deferredEntries, groups: result.report.curriculumGroups })}\n`);
}).catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });
