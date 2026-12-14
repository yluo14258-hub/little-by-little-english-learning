# Expression Content V1 (draft)

`catalog.json` contains the 150 frozen A1–A2 everyday expressions as Content V1 Entries, with 151 LearningItems and Examples. `Good morning.` and its Golden Entry, Item, Example, evidence, review status and licence provenance are reused unchanged. The other 149 Entries and 150 Items/Examples are project-authored **drafts** awaiting human acceptance.

`editorial-input.tsv` is the editable teaching text; `∅` means an optional tone note or response was not authored. `usage-notes.json` carries scene, situation, communicative purpose, politeness, tone and optional response, keyed by LearningItem ID; it does not alter the core Content V1 schema. `scripts/produce-expression-content.py` deterministically builds the Catalog, QA report, review queue and fixed 50-expression sample from the frozen list and editorial input. Run it with `--check` to verify generated files.

The separate `expressionDraftContentRepository` reads these drafts for editorial use. Published learning-page repositories remain unchanged. Project-authored examples and optional responses are not Tatoeba adoptions. Seven Tatoeba exact-occurrence pointers in the selection list are unreviewed, and they provide neither example approval nor frequency/CEFR evidence. New CEFR levels remain project editorial recommendations. No whole-utterance IPA was produced.

`qa-report.json` records structural completeness and the current editorial pass, while `review-queue.json` preserves the 149 entries still requiring human acceptance. An empty confirmed-issue list does not mean that all drafts were human approved.
