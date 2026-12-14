import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { inspectCefrJVocabulary, inspectFrequencyCsv, parseBritfone } from '../lib/content/import/adapters';
import { dryRunA1A2, type InvalidSourceRow } from '../lib/content/import/dry-run';

type Source = { path: string; sha256: string };
type FrequencySource = Source & { columns: { word: string; rank: string } };
interface Manifest {
  cefrJ: Source;
  britfone?: Source;
  ngsl?: FrequencySource;
  ngslSpoken?: FrequencySource;
}

/** Input checksums make a repeated dry run refer to exactly the same source bytes. */
export async function runDryRun(manifestPath: string) {
  const folder = dirname(resolve(manifestPath));
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Manifest;
  const readChecked = async (source: Source) => {
    const bytes = await readFile(resolve(folder, source.path));
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== source.sha256) throw new Error(`SHA-256 mismatch: ${source.path}`);
    return bytes.toString('utf8');
  };
  const cefr = inspectCefrJVocabulary(await readChecked(manifest.cefrJ));
  const britfone = manifest.britfone ? parseBritfone(await readChecked(manifest.britfone)) : undefined;
  const ngsl = manifest.ngsl ? inspectFrequencyCsv(await readChecked(manifest.ngsl), manifest.ngsl.columns) : undefined;
  const ngslSpoken = manifest.ngslSpoken ? inspectFrequencyCsv(await readChecked(manifest.ngslSpoken), manifest.ngslSpoken.columns) : undefined;
  const invalid: InvalidSourceRow[] = [
    ...cefr.invalid.map(row => ({ source: 'cefr-j' as const, ...row })),
    ...(ngsl?.invalid.map(row => ({ source: 'ngsl' as const, ...row })) ?? []),
    ...(ngslSpoken?.invalid.map(row => ({ source: 'ngsl-spoken' as const, ...row })) ?? []),
  ];
  return dryRunA1A2(cefr.records, { britfone, ngsl: ngsl?.records, ngslSpoken: ngslSpoken?.records }, invalid);
}

if (require.main === module) {
  if (!process.argv[2]) {
    process.stderr.write('Usage: node dry-run-learning-content.js <local-source-manifest.json>\n');
    process.exitCode = 1;
  } else runDryRun(process.argv[2]).then(report => process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)).catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
