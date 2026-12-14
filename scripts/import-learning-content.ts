import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseBritfone, parseCefrJVocabulary, parseFrequencyCsv, parseTatoeba } from '../lib/content/import/adapters';
import { importLearningContent, type ImportPlan, type ImportSources } from '../lib/content/import/pipeline';

type FileSource = { path: string; version: string };
type FrequencyFile = FileSource & { columns: { word: string; rank: string } };
interface Manifest {
  plan: string;
  output: string;
  sources?: {
    cefrJ?: FileSource;
    ngsl?: FrequencyFile;
    ngslSpoken?: FrequencyFile;
    britfone?: FileSource;
    tatoeba?: { sentences: string; links: string; version: string };
  };
}

/** Run after compiling with tsconfig.content-tests.json; no downloads or implicit source selection. */
export async function runImport(manifestPath: string): Promise<string> {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Manifest;
  const folder = dirname(resolve(manifestPath));
  const read = (path: string) => readFile(resolve(folder, path), 'utf8');
  const plan = JSON.parse(await read(manifest.plan)) as ImportPlan;
  const files = manifest.sources ?? {};
  const sources: ImportSources = {};
  if (files.cefrJ) sources.cefrJ = { version: files.cefrJ.version, records: parseCefrJVocabulary(await read(files.cefrJ.path)) };
  if (files.ngsl) sources.ngsl = { version: files.ngsl.version, records: parseFrequencyCsv(await read(files.ngsl.path), files.ngsl.columns) };
  if (files.ngslSpoken) sources.ngslSpoken = { version: files.ngslSpoken.version, records: parseFrequencyCsv(await read(files.ngslSpoken.path), files.ngslSpoken.columns) };
  if (files.britfone) sources.britfone = { version: files.britfone.version, records: parseBritfone(await read(files.britfone.path)) };
  if (files.tatoeba) sources.tatoeba = { version: files.tatoeba.version, records: parseTatoeba(await read(files.tatoeba.sentences), await read(files.tatoeba.links)) };
  const catalog = importLearningContent(plan, sources);
  const output = resolve(folder, manifest.output);
  await writeFile(output, `${JSON.stringify(catalog, null, 2)}\n`, { flag: 'wx' });
  return output;
}

if (require.main === module) {
  const manifestPath = process.argv[2];
  if (!manifestPath) {
    process.stderr.write('Usage: node import-learning-content.js <manifest.json>\n');
    process.exitCode = 1;
  } else runImport(manifestPath).then(path => process.stdout.write(`Wrote ${path}\n`)).catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
