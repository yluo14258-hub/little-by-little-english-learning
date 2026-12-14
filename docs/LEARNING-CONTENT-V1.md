# Learning Content V1

`lib/content/types.ts` defines project-owned entries, learning senses, independent examples and audit-only source evidence. `lib/content/local.ts` is the feature-facing repository entry point. Its read methods return promises so a later remote storage adapter can keep the same feature-facing contract. The small `data/learning-content/v1.json` catalog is a hand-written pilot, not the formal A1/A2 import; existing prototype pages still use their current mock data.

Importing is an editorial step. A JSON plan assigns permanent `ent_`, `itm_` and `ex_` IDs, Chinese meanings, sense keys and statuses. Optional source snapshots add CEFR, frequency, IPA and example candidates. `lib/content/import/pipeline.ts` combines them, validates the result and converts frequency rankings to a source-independent `priorityScore`. Source rows and versions stay in `evidence`; the repository does not expose them to learning features. Source updates must keep the plan's IDs. Retire published items instead of deleting their IDs after users have history.

To try an import, compile the focused tools and tests with `pnpm exec tsc -p tsconfig.content-tests.json`, then run `node /tmp/english-content-tests/scripts/import-learning-content.js /absolute/path/manifest.json`. Run the focused tests with `node --test /tmp/english-content-tests/tests/content.spec.js`. Paths inside the manifest are relative to it. Output creation refuses to overwrite an existing file; review the generated catalog before replacing the version-controlled pilot.

Manifest shape:

```json
{
  "plan": "plan.json",
  "output": "result.json",
  "sources": {
    "cefrJ": { "path": "cefr-j.csv", "version": "1.5" },
    "ngsl": { "path": "ngsl.csv", "version": "1.2", "columns": { "word": "Lemma", "rank": "Rank" } },
    "ngslSpoken": { "path": "spoken.csv", "version": "snapshot-name", "columns": { "word": "token", "rank": "position" } },
    "britfone": { "path": "britfone.txt", "version": "snapshot-name" },
    "tatoeba": { "sentences": "sentences.tsv", "links": "links.tsv", "version": "snapshot-name" }
  }
}
```

The plan has `contentVersion`, `entries`, `items` and `examples`, matching `ImportPlan` in the code. A word item may get CEFR from a matching CEFR-J row or provide an editorial `cefrLevel`; phrases and expressions can supply their own level. Tatoeba examples select a reviewed English/Chinese ID pair. `displayIpa` is editorial and optional; Britfone IPA is retained only as raw candidate data. All sources are optional, but every imported item needs a CEFR level and every entity gets project provenance. This stage does not fetch datasets or generate meanings.

Before a full import, pin exact source snapshots, check attribution/licensing for the selected records, review ambiguous senses and translations, and approve display IPA. The importer deliberately does not guess those editorial decisions.
