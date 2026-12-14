import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inspectFrequencyCsv, parseBritfone, parseCefrJVocabulary, parseFrequencyCsv, parseTatoeba } from '../lib/content/import/adapters';
import { importLearningContent, type ImportPlan } from '../lib/content/import/pipeline';
import { dryRunA1A2 } from '../lib/content/import/dry-run';
import { learningContentRepository } from '../lib/content/local';
import { createContentRepository } from '../lib/content/repository';
import { validateContent } from '../lib/content/validate';
import { runImport } from '../scripts/import-learning-content';

const plan: ImportPlan = {
  contentVersion: 'v1-test',
  entries: [
    { id: 'ent_bank', kind: 'word', text: 'bank', status: 'published', displayIpa: '/bæŋk/' },
    { id: 'ent_in-front-of', kind: 'phrase', text: 'in front of', status: 'published' },
    { id: 'ent_how-are-you', kind: 'expression', text: 'How are you?', status: 'draft' },
  ],
  items: [
    { id: 'itm_bank-finance', entryId: 'ent_bank', senseKey: 'finance', partOfSpeech: 'n', meaning: { primaryZh: '银行' }, status: 'published' },
    { id: 'itm_bank-river', entryId: 'ent_bank', senseKey: 'river', cefrLevel: 'B1', partOfSpeech: 'noun', meaning: { primaryZh: '河岸' }, status: 'published' },
    { id: 'itm_in-front-of-place', entryId: 'ent_in-front-of', senseKey: 'place', cefrLevel: 'A2', meaning: { primaryZh: '在……前面' }, status: 'published' },
    { id: 'itm_how-are-you-greeting', entryId: 'ent_how-are-you', senseKey: 'greeting', cefrLevel: 'A1', meaning: { primaryZh: '你好吗？' }, status: 'draft' },
  ],
  examples: [
    { id: 'ex_bank-tatoeba', learningItemId: 'itm_bank-finance', status: 'published', source: 'tatoeba', englishId: '101', chineseId: '202' },
  ],
};
const sources = {
  cefrJ: { version: '1.5', records: parseCefrJVocabulary('headword,pos,CEFR,CoreInventory 1,CoreInventory 2,Threshold\nbank,noun,A1,"core, common",,\n') },
  ngsl: { version: '1.2', records: parseFrequencyCsv('Lemma,Rank\nbank,200\n', { word: 'Lemma', rank: 'Rank' }) },
  ngslSpoken: { version: 'snapshot-1', records: parseFrequencyCsv('token,position\nbank,80\n', { word: 'token', rank: 'position' }) },
  britfone: { version: '3.0.1', records: parseBritfone('BANK(1), b ˈæ ŋ k\nBANK(2), b ˈeɪ ŋ k\nIN_FRONT_OF, ɪ n f ɹ ˈɐ n t ə v\n') },
  tatoeba: { version: 'snapshot-1', records: parseTatoeba('101\teng\tI went to the bank.\n202\tcmn\t我去了银行。\n', '101\t202\n202\t101\n') },
};

test('real source shapes become project-owned entries, senses and examples', () => {
  const catalog = importLearningContent(plan, sources);
  assert.deepEqual(catalog.entries.map(row => row.kind), ['word', 'phrase', 'expression']);
  assert.deepEqual(catalog.items.filter(row => row.entryId === 'ent_bank').map(row => [row.id, row.meaning.primaryZh]), [
    ['itm_bank-finance', '银行'], ['itm_bank-river', '河岸'],
  ]);
  assert.equal(catalog.items[0].cefrLevel, 'A1');
  assert.equal(catalog.items[0].partOfSpeech, 'noun');
  assert.equal(catalog.examples[0].origin.externalSentenceId, '101');
  assert.equal(catalog.examples[0].chinese, '我去了银行。');
  assert.deepEqual(catalog.entries[0].pronunciation?.rawVariants.map(row => row.ipa), ['b ˈæ ŋ k', 'b ˈeɪ ŋ k']);
  assert.equal(catalog.entries[0].pronunciation?.displayIpa, '/bæŋk/');
  assert.equal(catalog.entries[1].pronunciation, undefined); // Never construct phrase IPA from Britfone.
  assert.deepEqual(validateContent(catalog), []);
});

test('NGSL changes affect priority and audit evidence, never canonical IDs or source-shaped fields', () => {
  const first = importLearningContent(plan, sources);
  const changed = importLearningContent(plan, { ...sources, ngsl: { version: 'replacement', records: parseFrequencyCsv('word,frequency\nbank,1\n', { word: 'word', rank: 'frequency' }) } });
  assert.deepEqual(changed.items.map(row => row.id), first.items.map(row => row.id));
  assert.notEqual(changed.items[0].priorityScore, first.items[0].priorityScore);
  assert.equal(JSON.stringify(changed.items).includes('ngsl'), false);
  assert.equal(JSON.stringify(changed.entries).includes('ngsl'), false);
  assert.ok(changed.evidence.some(row => row.source === 'ngsl' && row.sourceVersion === 'replacement'));
  assert.ok(changed.evidence.some(row => row.source === 'ngsl-spoken'));
  assert.ok(changed.evidence.some(row => row.source === 'cefr-j'));
  assert.ok(changed.evidence.some(row => row.source === 'britfone'));
  assert.ok(changed.evidence.some(row => row.source === 'tatoeba'));
});

test('repository exposes only published content, without source evidence', async () => {
  const repository = createContentRepository(importLearningContent(plan, sources));
  assert.equal((await repository.getItem('itm_bank-finance'))?.examples.length, 1);
  assert.equal(await repository.getItem('itm_how-are-you-greeting'), undefined);
  assert.equal((await repository.listItems({ kind: 'word', cefrLevel: 'B1' })).length, 1);
  assert.equal('evidence' in (await repository.getItem('itm_bank-finance'))!, false);
  assert.equal((await learningContentRepository.getItem('itm_apple-fruit'))?.item.meaning.primaryZh, '苹果');
});

test('validation rejects duplicates, broken references and invalid source/POS/CEFR', () => {
  const catalog = importLearningContent(plan, sources);
  const broken = structuredClone(catalog);
  broken.items[1].id = broken.items[0].id;
  broken.examples[0].learningItemId = 'itm_missing';
  broken.items[0].cefrLevel = 'C9' as typeof broken.items[0]['cefrLevel'];
  broken.entries[0].kind = 'sentence' as typeof broken.entries[0]['kind'];
  broken.evidence[0].target.id = 'ent_missing';
  const issues = validateContent(broken).join('\n');
  for (const expected of ['Duplicate ID', 'missing item', 'invalid CEFR', 'invalid kind', 'broken target']) assert.match(issues, new RegExp(expected));
  const missingEvidence = structuredClone(catalog);
  missingEvidence.evidence = missingEvidence.evidence.filter(row => row.target.id !== 'ent_in-front-of');
  assert.match(validateContent(missingEvidence).join('\n'), /ent_in-front-of: source evidence required/);
  assert.throws(() => importLearningContent({ ...plan, items: [{ ...plan.items[0], partOfSpeech: 'mystery' }] }, sources), /Unsupported part of speech/);
  assert.throws(() => importLearningContent({ ...plan, examples: [{ ...plan.examples[0], source: 'tatoeba', englishId: '999', chineseId: '202' }] as ImportPlan['examples'] }, sources), /not found/);
});

test('example evidence keeps the full ex_ ID stem without collisions and is deterministic', () => {
  const examplePlan: ImportPlan = { ...plan, examples: [
    { id: 'ex_apple-eat', learningItemId: 'itm_bank-finance', source: 'project', english: 'I ate an apple.', chinese: '我吃了一个苹果。', status: 'draft' },
    { id: 'ex_bpple-eat', learningItemId: 'itm_bank-finance', source: 'project', english: 'I ate another apple.', chinese: '我又吃了一个苹果。', status: 'draft' },
  ] };
  const first = importLearningContent(examplePlan, sources);
  const ids = first.evidence.filter(row => row.target.kind === 'example').map(row => row.id);
  assert.deepEqual(ids, ['ev_apple-eat-example-project-1', 'ev_bpple-eat-example-project-1']);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(importLearningContent(examplePlan, sources), first);
});

test('local import command writes a validated catalog once, without overwriting it', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'learning-content-'));
  try {
    await writeFile(join(folder, 'plan.json'), JSON.stringify(plan));
    await writeFile(join(folder, 'cefr.csv'), 'headword,pos,CEFR\nbank,noun,A1\n');
    await writeFile(join(folder, 'sentences.tsv'), '101\teng\tI went to the bank.\n202\tcmn\t我去了银行。\n');
    await writeFile(join(folder, 'links.tsv'), '101\t202\n');
    const manifest = { plan: 'plan.json', output: 'result.json', sources: {
      cefrJ: { path: 'cefr.csv', version: '1.5' },
      tatoeba: { sentences: 'sentences.tsv', links: 'links.tsv', version: 'snapshot-1' },
    } };
    const manifestPath = join(folder, 'manifest.json');
    await writeFile(manifestPath, JSON.stringify(manifest));
    const output = await runImport(manifestPath);
    assert.equal(JSON.parse(await readFile(output, 'utf8')).items[0].id, 'itm_bank-finance');
    await assert.rejects(runImport(manifestPath), /EEXIST/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('official pilot extracts retain 40 stable senses and 22 auditable sentence candidates', async () => {
  const base = join(process.cwd(), 'data/learning-content/pilot');
  const file = (name: string) => readFileSync(join(base, name), 'utf8');
  const goldenPlan = JSON.parse(file('golden-plan.json')) as ImportPlan;
  const sourceManifest = JSON.parse(file('source-manifest.json'));
  const editorialReview = JSON.parse(file('editorial-review.json'));
  for (const [name, expected] of [
    ['cefr-j-selected.csv', sourceManifest.sources.cefrJ.selectedRowsSha256],
    ['ngsl-selected.csv', sourceManifest.sources.ngsl.selectedRowsSha256],
    ['ngsl-spoken-selected.csv', sourceManifest.sources.ngslSpoken.selectedRowsSha256],
    ['britfone-selected.csv', sourceManifest.sources.britfone.selectedRowsSha256],
    ['tatoeba-sentences.tsv', sourceManifest.sources.tatoeba.selectedSentencesSha256],
    ['tatoeba-links.tsv', sourceManifest.sources.tatoeba.selectedLinksSha256],
  ]) assert.equal(createHash('sha256').update(file(name)).digest('hex'), expected);
  const goldenSources = {
    cefrJ: { version: '1.6', records: parseCefrJVocabulary(file('cefr-j-selected.csv')) },
    ngsl: { version: '1.2', records: parseFrequencyCsv(file('ngsl-selected.csv'), { word: 'Lemma', rank: 'SFI Rank' }) },
    ngslSpoken: { version: '1.2', records: parseFrequencyCsv(file('ngsl-spoken-selected.csv'), { word: 'Lemma', rank: 'Rank' }) },
    britfone: { version: '3.0.1', records: parseBritfone(file('britfone-selected.csv')) },
    tatoeba: { version: '2026-09-26', records: parseTatoeba(file('tatoeba-sentences.tsv'), file('tatoeba-links.tsv')) },
  };
  const catalog = importLearningContent(goldenPlan, goldenSources);
  assert.deepEqual(importLearningContent(goldenPlan, goldenSources), catalog);
  assert.equal(catalog.entries.length, 33);
  assert.equal(catalog.items.length, 40);
  assert.equal(catalog.items.find(item => item.id === 'itm_can-container')?.meaning.primaryZh, '罐；罐子');
  assert.equal(catalog.items.find(item => item.id === 'itm_can-able')?.meaning.primaryZh, '能；会');
  assert.equal(catalog.examples.some(example => example.learningItemId === 'itm_can-container' || example.learningItemId === 'itm_can-able'), false);
  assert.equal(catalog.examples.length, 22);
  assert.equal(catalog.items.filter(item => item.status === 'reviewed').length, 38);
  assert.deepEqual(catalog.items.filter(item => item.status === 'draft').map(item => item.id), ['itm_bank-deposit', 'itm_right-direction']);
  assert.equal(editorialReview.reviewedLearningItems, 38);
  assert.equal(editorialReview.meaningCorrections['itm_can-container'].approvedPrimaryZh, '罐；罐子');
  assert.deepEqual(Object.keys(editorialReview.draftLearningItems), ['itm_bank-deposit', 'itm_right-direction']);
  assert.ok(catalog.items.every(item => item.status !== 'published'));
  assert.equal(catalog.examples.filter(row => row.origin.translationAdaptedByProject).length, 5);
  assert.equal(catalog.examples.filter(row => row.origin.source === 'project').length, 3);
  assert.equal(catalog.examples.find(row => row.id === 'ex_apple-eat')?.english, 'I eat an apple every day.');
  assert.equal(catalog.examples.find(row => row.id === 'ex_apple-eat')?.origin.source, 'project');
  assert.equal(catalog.examples.find(row => row.id === 'ex_water-boil')?.chinese, '烧点水。');
  assert.equal(catalog.examples.find(row => row.id === 'ex_water-boil')?.origin.externalSentenceId, '64141');
  assert.equal(catalog.evidence.find(row => row.target.id === 'ex_apple-eat' && row.source === 'tatoeba')?.metadata?.candidateOnly, 'true');
  assert.equal(catalog.evidence.find(row => row.target.id === 'ex_water-boil' && row.source === 'project')?.metadata?.translationAdaptedByProject, 'true');
  const pronunciation = (text: string) => catalog.entries.find(row => row.text === text)?.pronunciation?.rawVariants;
  assert.deepEqual(pronunciation('read')?.map(row => [row.variant, row.usage, row.context]), [
    [1, 'primary', 'base and present tense'], [2, 'inflected', 'past tense and past participle'],
  ]);
  assert.deepEqual(pronunciation('can')?.map(row => row.usage), ['weak', 'primary']);
  assert.deepEqual(pronunciation('schedule')?.map(row => row.usage), ['primary', 'alternate']);
  assert.equal(catalog.entries.find(row => row.text === 'schedule')?.pronunciation?.displayIpa, undefined);
  assert.equal(catalog.evidence.filter(row => row.source === 'cefr-j').length, 40);
  assert.equal(catalog.evidence.filter(row => row.source === 'ngsl').length, 29);
  assert.equal(catalog.evidence.filter(row => row.source === 'ngsl-spoken').length, 19);
  assert.equal(catalog.evidence.filter(row => row.source === 'tatoeba').length, 22);
  assert.equal(catalog.evidence.find(row => row.source === 'britfone' && row.target.id === 'ent_apple')?.recordId, '751');
  assert.equal(new Set(catalog.evidence.map(row => row.id)).size, catalog.evidence.length);
  assert.ok(catalog.evidence.some(row => row.id === 'ev_apple-eat-example-project-1'));
  assert.equal(validateContent(catalog).length, 0);
  assert.deepEqual(JSON.parse(file('golden-catalog.json')), JSON.parse(JSON.stringify(catalog)));
  assert.equal((await createContentRepository(catalog, { includeUnpublished: true }).listItems()).length, 40);
  assert.equal((await createContentRepository(catalog).listItems()).length, 0);
  assert.equal(sourceManifest.sources.ngsl.officialSite, 'https://www.newgeneralservicelist.com/new-general-service-list');
  assert.equal(sourceManifest.sources.ngslSpoken.officialSite, 'https://www.newgeneralservicelist.com/ngsl-spoken');
  assert.equal(sourceManifest.sources.ngsl.license, 'CC BY-SA 4.0');
  assert.equal(sourceManifest.sources.ngslSpoken.license, 'CC BY-SA 4.0');
});

test('source rows with unavailable spoken rank remain audit exceptions', () => {
  const source = inspectFrequencyCsv('Lemma,Rank,SFI,U\nwater,2,80,100\nTRUE,#N/A,#N/A,#N/A\n', { word: 'Lemma', rank: 'Rank' });
  assert.equal(source.records.length, 1);
  assert.deepEqual(source.invalid.map(row => row.row), [3]);
  const report = dryRunA1A2(parseCefrJVocabulary('headword,pos,CEFR\nwater,noun,A1\n'),
    { ngslSpoken: source.records }, source.invalid.map(row => ({ source: 'ngsl-spoken', ...row })));
  assert.equal(report.invalidRecords, 1);
  assert.equal(report.sourceEvidenceAnomalies, 1);
  assert.equal(report.metadataValidationFailures, 0);
  assert.equal(report.ngslSpoken.matched?.count, 1);
});

test('dry run distinguishes unavailable rankings from zero matches and is deterministic', () => {
  const records = parseCefrJVocabulary('headword,pos,CEFR\ncan,modal auxiliary,A1\ncan,noun,A2\nnext to,preposition,A2\nto,infinitive-to,A1\n');
  const ipa = parseBritfone('CAN(1), k ə n\nCAN(2), k ˈæ n\n');
  const first = dryRunA1A2(records, { britfone: ipa });
  assert.deepEqual(first, dryRunA1A2(records, { britfone: ipa }));
  assert.equal(first.rawRecords, 4);
  assert.equal(first.multiWord.count, 1);
  assert.equal(first.ambiguousHeadwords.count, 1);
  assert.equal(first.britfone.multiplePronunciations.count, 2);
  assert.equal(first.ngsl.available, false);
  assert.equal(first.ngsl.matched, null);
  const withRanks = dryRunA1A2(records, { britfone: ipa, ngsl: parseFrequencyCsv('word,rank\ncan,5\n', { word: 'word', rank: 'rank' }) });
  assert.deepEqual(withRanks.ngsl.matched, { count: 2, percent: 50 });
});
