"""Build a frozen editorial batch; never publish it to the live repository."""
from __future__ import annotations

import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CORE = ROOT / "data/learning-content/core-word-selection-v1"
PILOT = ROOT / "data/learning-content/pilot"
OUT = ROOT / "data/learning-content/batch-1"
VERSION = "core-batch-1-editorial-v1"
SAMPLE_POSITIONS = [1, 3, 4, 7, 9, 14, 26, 32, 47, 53, 65, 77, 92, 96, 105, 116,
                    128, 135, 147, 165, 168, 178, 199, 206, 214, 231, 245, 256, 290, 300]
SAMPLE_POSITIONS_BATCH2 = [301, 307, 310, 330, 341, 351, 363, 375, 386, 390,
                           394, 401, 413, 425, 438, 450, 462, 474, 486, 496,
                           501, 513, 522, 537, 549, 561, 574, 585, 597, 603,
                           613, 625, 637, 649, 661, 673, 685, 710, 755, 800]
SAMPLE_POSITIONS_BATCH3 = sorted(set(range(801, 2082, 25)) |
                                 {802, 849, 922, 981, 1051, 1228, 1548, 1909, 2081})
REVIEW_REASONS = {
    ("account", "noun"): "Bank account and online account senses need an explicit A1–A2 scope decision",
    ("aeroplane", "noun"): "Two Britfone pronunciations need a learner display choice",
    ("affair", "noun"): "Matter/event and personal-relationship senses cannot be merged without context",
    ("anymore", "adverb"): "Negative-sentence usage and teaching example need editorial review",
    ("bad", "adverb"): "Adverbial bad is colloquial; appropriateness for this course needs review",
    ("bear", "verb"): "Carry and endure senses need a specific course decision",
    ("being", "noun"): "Noun sense and teaching context need review",
    ("being", "verb"): "Verb form and its relation to be need review",
}

# These are editorial usage decisions, not changes to Britfone's raw variants.
# Other multiple pronunciations remain separately flagged for variant review.
CONTEXTUAL_PRONUNCIATIONS = {
    "a": ("/ə/", "常规弱读 /ə/；强调时强读 /eɪ/。"),
    "an": ("/ən/", "常规弱读 /ən/；强调时强读 /æn/。"),
    "and": ("/ənd/", "常规弱读 /ənd/；强调时强读 /ænd/。"),
    "as": ("/æz/", "主展示强读 /æz/；非重读语境可弱读 /əz/。"),
    "at": ("/ət/", "常规弱读 /ət/；强调时强读 /æt/。"),
    "be": ("/biː/", "基础形式主展示 /biː/，弱读 /bɪ/；am、is、are、was、were、been 为关联词形，本批不作独立课程。"),
    "because": ("/bɪˈkɒz/", "主展示 /bɪˈkɒz/；另一 Britfone 变体 /bɪˈkəz/。"),
    "can": ("/kæn/", "情态动词非重读时 /kən/、强调时 /kæn/；容器名词只用 /kæn/。"),
    "to": ("/tə/", "常规弱读 /tə/；Britfone 另收 /tʊ/ 与重读 /tuː/，具体语境未逐项绑定。"),
}


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(name: str, data: object, check: bool, output_dir: Path = OUT) -> None:
    path = output_dir / name
    rendered = data if isinstance(data, str) and name.endswith(".md") else json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if check:
        if not path.exists() or path.read_text(encoding="utf-8") != rendered:
            raise ValueError(f"Saved batch artifact differs: {name}")
    else:
        if not path.exists() or path.read_text(encoding="utf-8") != rendered:
            path.write_text(rendered, encoding="utf-8")


LEARNER_SYMBOLS = {"ɹ": "r", "ɛ": "e", "ɐ": "ʌ"}
VOWELS = set("aeiouɪʊæɑɒɔəʌɜɨɯɶøœy")
TWO_CONSONANT_ONSETS = {"pl", "pr", "bl", "br", "tr", "dr", "kl", "kr", "gl", "gr",
                        "fl", "fr", "sl", "sm", "sn", "sp", "st", "sk", "sw", "tw", "kw"}
THREE_CONSONANT_ONSETS = {"spl", "spr", "str", "skr", "skw", "skj"}
# Explicit editorial choice among existing Britfone variants; never a fabricated IPA.
PRIMARY_VARIANT_SELECTIONS = {"contact": 2, "contrast": 2, "desert": 2, "everyday": 2,
                              "have": 2, "present": 2, "record": 2, "subject": 2,
                              "survey": 2, "that": 2, "you": 3}
UNRESOLVED_VARIANT_NOTES = {
    "close": "形容词采用 /kləʊs/；动词候选 /kləʊz/，动词义项待审核。",
    "contact": "名词采用首音节重读变体；动词候选为末音节重读，义项发音关联待审核。",
    "contrast": "名词采用首音节重读变体；另一变体用途待审核。",
    "desert": "沙漠义采用首音节重读变体；另一变体用途待审核。",
    "everyday": "日常的采用首音节主重音变体；另一合法重音形式用途待审核。",
    "excuse": "名词采用末尾清辅音 s 的变体；另一变体用途待审核。",
}


def learner_symbols(value: str) -> str:
    """Only approved glyph substitutions; no vowel or phoneme substitutions."""
    return value.translate(str.maketrans(LEARNER_SYMBOLS))


def ipa_letters(value: str) -> str:
    """Compare phoneme sequence without conflating raw IPA and display IPA."""
    return (learner_symbols(value).replace("/", "").replace(" ", "")
            .replace("ˈ", "").replace("ˌ", ""))


def ipa_signature(value: str) -> tuple[str, list[tuple[str, int | None]]]:
    """Compare phonemes and stressed vowel nuclei, allowing syllable-onset mark layout."""
    cleaned = learner_symbols(value).replace("/", "").replace(" ", "")
    base = "".join(char for char in cleaned if char not in "ˈˌ")
    marks = []
    offset = 0
    for char in cleaned:
        if char in "ˈˌ":
            marks.append((char, next((i for i in range(offset, len(base)) if base[i] in VOWELS), None)))
        else:
            offset += 1
    return base, marks


def display_matches_raw(raw: str, display: str) -> bool:
    raw_base, raw_marks = ipa_signature(raw)
    display_base, display_marks = ipa_signature(display)
    if raw_base != display_base:
        return False
    if raw_marks == display_marks:
        return True
    # A single syllable's lexical stress is implicit in conventional learner IPA.
    nuclei = sum(token.lstrip("ˈˌ")[0] in VOWELS for token in learner_symbols(raw).split()
                 if token.lstrip("ˈˌ"))
    return nuclei == 1 and len(raw_marks) == 1 and raw_marks[0][0] == "ˈ" and not display_marks


def display_from_raw(raw: str) -> str:
    """Deterministic British learner layout of a chosen Britfone phoneme sequence."""
    tokens = learner_symbols(raw).split()
    nuclei = [i for i, token in enumerate(tokens) if token.lstrip("ˈˌ")[:1] in VOWELS]
    markers = []
    for i, token in enumerate(tokens):
        if not token.startswith(("ˈ", "ˌ")):
            continue
        if len(nuclei) == 1 and token.startswith("ˈ"):
            tokens[i] = token[1:]
            continue  # Implicit lexical stress in a monosyllable.
        previous = max((n for n in nuclei if n < i), default=-1)
        onset = tokens[previous + 1:i]
        if previous == -1:
            start = 0
        elif len(onset) >= 3 and "".join(onset[-3:]) in THREE_CONSONANT_ONSETS:
            start = i - 3
        elif len(onset) >= 2 and "".join(onset[-2:]) in TWO_CONSONANT_ONSETS:
            start = i - 2
        else:
            start = i - min(1, len(onset))
        markers.append((start, token[0]))
        tokens[i] = token[1:]
    for index, marker in reversed(markers):
        tokens.insert(index, marker)
    display = "/" + "".join(tokens) + "/"
    if not display_matches_raw(raw, display):
        raise ValueError(f"Cannot lay out learner stress without changing the source: {raw}")
    return display


def words_in(text: str, word: str) -> bool:
    irregular = {"buy": ["bought"], "bring": ["brought"], "build": ["built"],
                 "begin": ["began", "begun"], "become": ["became"],
                 "breathe": ["breathed"], "break": ["broke", "broken"],
                 "bear": ["bore", "borne"], "bend": ["bent"]}
    forms = {word, word + "s", word + "es", word + "ed", word + "ing"}
    if word.endswith("e"):
        forms.update([word[:-1] + "ed", word[:-1] + "ing"])
    if word.endswith("y"):
        forms.update([word[:-1] + "ies", word[:-1] + "ied"])
    if len(word) > 2:
        forms.update([word + word[-1] + "ed", word + word[-1] + "ing"])
    forms.update(irregular.get(word, []))
    return any(re.search(r"(?<![A-Za-z])" + re.escape(form) + r"(?![A-Za-z])", text, re.I)
               for form in forms)


def produce(check: bool = False, batch: int = 1) -> dict:
    if batch not in (1, 2, 3):
        raise ValueError("Only frozen editorial batches 1–3 are supported")
    start, end = {1: (1, 300), 2: (301, 800), 3: (801, 2081)}[batch]
    output_dir = ROOT / f"data/learning-content/batch-{batch}"
    version = f"core-batch-{batch}-editorial-v1"
    sample_positions = {1: SAMPLE_POSITIONS, 2: SAMPLE_POSITIONS_BATCH2,
                        3: SAMPLE_POSITIONS_BATCH3}[batch]
    core_path = CORE / "core-word-list-v1.json"
    skeleton_path = CORE / "learning-item-skeletons-v1.json"
    evidence_path = CORE / "core-source-evidence-v1.json"
    candidates_path = CORE / "example-candidate-pool-v1.json"
    golden_path = PILOT / "golden-catalog.json"
    input_path = output_dir / "editorial-input.tsv"
    selection_path = output_dir / "tatoeba-selections.tsv"
    display_path = PILOT / "vertical-slice-display-ipa-v1.json"
    final_examples_path = ROOT / "data/learning-content/core-word-finalization-v1/golden-example-decisions.json"
    sense_decisions_path = ROOT / "data/learning-content/core-word-finalization-v1/sense-adjudications.json"
    variant_decisions_path = ROOT / "data/learning-content/core-word-finalization-v1/variant-adjudications.json"
    slots = read(core_path)["entries"][start - 1:end]
    boundaries = {1: ("a", "carrot"), 2: ("carry", "golf"), 3: ("good", "zoo")}[batch]
    if len(slots) != end - start + 1 or (slots[0]["word"], slots[-1]["word"]) != boundaries:
        raise ValueError(f"Frozen curriculum positions {start}–{end} changed")
    by_word = {slot["word"]: slot for slot in slots}
    if len(by_word) != len(slots):
        raise ValueError("Duplicate course word")
    skeletons = defaultdict(list)
    for row in read(skeleton_path)["entries"]:
        if row["entryId"] in {slot["entryId"] for slot in slots}:
            skeletons[row["entryId"]].append(row)
    source = {row["entryId"]: row for row in read(evidence_path)["entries"]}
    golden = read(golden_path)
    golden_entries = {row["id"]: row for row in golden["entries"]}
    golden_item_ids = {row["id"] for row in golden["items"]}
    display = {row["entryId"]: row for row in read(display_path)["entries"]}
    candidates = {row["id"]: row for row in read(candidates_path)["entries"]}
    final_examples = {row["itemId"]: row for row in read(final_examples_path)["examples"]}
    additional_golden_items = defaultdict(list)
    for row in read(final_examples_path)["additionalItems"]:
        additional_golden_items[row["word"]].append(row)
    excluded_senses = {}
    for group in read(sense_decisions_path)["excludedFromIndependentV1Items"]:
        for target in group["targets"]:
            key = tuple(target.split("|"))
            if len(key) != 2 or key in excluded_senses:
                raise ValueError(f"Duplicate or invalid sense adjudication: {target}")
            excluded_senses[key] = group["reason"]
    variant_data = read(variant_decisions_path)
    variant_decisions = {row["word"]: ("accepted", row["reason"])
                         for row in variant_data["accepted"]}
    for row in variant_data["unresolved"]:
        if row["word"] in variant_decisions:
            raise ValueError(f"Conflicting variant decision: {row['word']}")
        variant_decisions[row["word"]] = ("unresolved", row["reason"])
    selection = {row["entryId"]: row for row in read(CORE / "catalog.json")["entries"]}
    rows = defaultdict(list)
    for line_number, line in enumerate(input_path.read_text(encoding="utf-8").splitlines(), 1):
        if not line or line.startswith("#"):
            continue
        fields = line.split("|")
        if len(fields) != 7:
            raise ValueError(f"Editorial row {line_number} needs seven fields")
        word, pos, sense, meaning, ipa, english, chinese = fields
        if word not in by_word or by_word[word]["entryId"] in golden_entries:
            raise ValueError(f"Unknown or Golden-owned editorial word: {word}")
        if pos not in by_word[word]["partOfSpeech"] or not re.fullmatch(r"[a-z][a-z0-9-]*", sense):
            raise ValueError(f"Invalid POS/sense in editorial row {line_number}")
        if not all(fields) or (ipa not in {"AUTO", "PENDING"} and (not ipa.startswith("/") or not ipa.endswith("/"))) or not words_in(english, word):
            raise ValueError(f"Incomplete row or target word missing from example: {word}/{pos}")
        if any(existing[1] == pos and existing[2] == sense for existing in rows[word]):
            raise ValueError(f"Duplicate LearningItem proposal: {word}/{pos}/{sense}")
        if any(existing[1] == pos for existing in rows[word]):
            raise ValueError(f"Multiple same-POS senses need explicit separate review: {word}/{pos}")
        if rows[word] and any(existing[4] != ipa for existing in rows[word]):
            raise ValueError(f"Entry IPA disagrees between senses: {word}")
        rows[word].append(fields)
    selections = {}
    used_candidate_ids = set()
    for line_number, line in enumerate(selection_path.read_text(encoding="utf-8").splitlines(), 1):
        if not line or line.startswith("#"):
            continue
        fields = line.split("|")
        if len(fields) != 4:
            raise ValueError(f"Tatoeba selection row {line_number} needs four fields")
        word, pos, candidate_id, edited_chinese = fields
        candidate = candidates.get(candidate_id)
        if ((word, pos) in selections or candidate_id in used_candidate_ids or
                not candidate or word not in by_word or candidate["entryId"] != by_word[word]["entryId"] or
                not words_in(candidate["english"], word) or not edited_chinese or
                not any(row[1] == pos for row in rows[word])):
            raise ValueError(f"Invalid Tatoeba candidate decision: {word}/{pos}/{candidate_id}")
        selections[(word, pos)] = (candidate, edited_chinese)
        used_candidate_ids.add(candidate_id)

    catalog = {"schemaVersion": 1, "contentVersion": version, "entries": [], "items": [], "examples": [], "evidence": []}
    review = []
    excluded_review = []
    pronunciation_review = []
    ids = set()

    def add(kind: str, value: dict) -> None:
        if value["id"] in ids:
            raise ValueError(f"Duplicate ID: {value['id']}")
        ids.add(value["id"])
        catalog[kind].append(value)

    def project_evidence(target_kind: str, target_id: str, record: str, metadata: dict) -> None:
        evidence_id = f"ev_b{batch}-" + target_id.replace("_", "-") + "-project"
        add("evidence", {"id": evidence_id, "target": {"kind": target_kind, "id": target_id},
                         "source": "project", "sourceVersion": version, "recordId": record,
                         "metadata": metadata})

    for position, slot in enumerate(slots, start):
        entry_id, word = slot["entryId"], slot["word"]
        entry_skeletons = skeletons[entry_id]
        if not entry_skeletons:
            raise ValueError(f"Missing skeleton: {word}")
        golden_entry = golden_entries.get(entry_id)
        selected_rows = rows[word]
        matched_ipa = [row for row in source[entry_id]["britfone"]
                       if row.get("matchedForm", "").casefold() == word.casefold()]
        if golden_entry:
            entry = json.loads(json.dumps(golden_entry))
            if entry_id in display:
                entry.setdefault("pronunciation", {})["displayIpa"] = display[entry_id]["displayIpa"]
            if word == "can":
                # Batch-only learner display; the Golden raw variants and usage stay intact.
                entry.setdefault("pronunciation", {})["displayIpa"] = CONTEXTUAL_PRONUNCIATIONS[word][0]
            if not entry.get("pronunciation", {}).get("displayIpa") and matched_ipa:
                # Enrich only an absent learner display. Preserve every Golden raw
                # variant, usage decision, ID, and existing reviewed value.
                primary = next((row for row in matched_ipa
                                if any(raw["variant"] == int(row["metadata"]["variant"])
                                       and raw.get("usage") == "primary"
                                       for raw in entry["pronunciation"]["rawVariants"])), matched_ipa[0])
                entry.setdefault("pronunciation", {})["displayIpa"] = display_from_raw(primary["metadata"]["rawIpa"])
            add("entries", entry)
            golden_items = [row for row in golden["items"] if row["entryId"] == entry_id]
            for item in golden_items:
                add("items", item)
                for example in golden["examples"]:
                    if example["learningItemId"] == item["id"]:
                        add("examples", example)
            target_ids = {entry_id, *(item["id"] for item in golden_items),
                          *(example["id"] for example in catalog["examples"] if example["learningItemId"] in {item["id"] for item in golden_items})}
            for evidence in golden["evidence"]:
                if evidence["target"]["id"] in target_ids:
                    add("evidence", evidence)
            for item in golden_items:
                decision = final_examples.get(item["id"])
                if not decision:
                    continue
                if any(example["learningItemId"] == item["id"] for example in catalog["examples"]):
                    raise ValueError(f"Finalization would overwrite a Golden example: {item['id']}")
                candidate = candidates.get(decision.get("candidateId")) if decision.get("candidateId") else None
                if decision.get("candidateId") and (not candidate or candidate["entryId"] != entry_id):
                    raise ValueError(f"Invalid finalization candidate: {item['id']}")
                english = candidate["english"] if candidate else decision["english"]
                if not words_in(english, word):
                    raise ValueError(f"Finalization example lacks target: {item['id']}")
                example_id = f"ex_{entry_id[4:]}-{item['senseKey']}-final"
                origin = ({"source": "tatoeba", "externalSentenceId": candidate["englishSentenceId"],
                           "externalTranslationId": candidate["mandarinTranslationId"],
                           **({"translationAdaptedByProject": True} if decision["chinese"] != candidate["chinese"] else {})}
                          if candidate else {"source": "project"})
                add("examples", {"id": example_id, "learningItemId": item["id"],
                                 "english": english, "chinese": decision["chinese"],
                                 "origin": origin, "status": "draft"})
                project_evidence("example", example_id, example_id,
                                 {"editorialState": "draft-editorial-ready", "textSource":
                                  "tatoeba-editorially-selected" if candidate else "project-authored",
                                  "finalizationDecision": "golden-example-decisions.json",
                                  **({"candidateId": candidate["id"]} if candidate else {})})
                if candidate:
                    add("evidence", {"id": f"ev_b{batch}-{example_id.replace('_', '-')}-tatoeba-{candidate['englishSentenceId']}",
                                     "target": {"kind": "example", "id": example_id}, "source": "tatoeba",
                                     "sourceVersion": candidate["snapshotDate"],
                                     "recordId": candidate["englishSentenceId"],
                                     "metadata": {"candidateId": candidate["id"],
                                                  "translationId": candidate["mandarinTranslationId"],
                                                  "rawEnglish": candidate["english"],
                                                  "rawChinese": candidate["chinese"],
                                                  "editedChinese": decision["chinese"]}})
            for decision in additional_golden_items[word]:
                skeleton = next((row for row in entry_skeletons
                                 if row["partOfSpeech"] == decision["partOfSpeech"]), None)
                if not skeleton or any(item["partOfSpeech"] == decision["partOfSpeech"] for item in golden_items):
                    raise ValueError(f"Invalid Golden sense addition: {word}/{decision['partOfSpeech']}")
                item_id = f"itm_{entry_id[4:]}-{decision['senseKey']}"
                example_id = f"ex_{entry_id[4:]}-{decision['senseKey']}-final"
                if not words_in(decision["english"], word):
                    raise ValueError(f"Golden sense example lacks target: {word}")
                add("items", {"id": item_id, "entryId": entry_id, "senseKey": decision["senseKey"],
                              "cefrLevel": skeleton["cefrLevels"][0],
                              "partOfSpeech": decision["partOfSpeech"],
                              "meaning": {"primaryZh": decision["meaning"]},
                              "priorityScore": selection[entry_id]["selection"]["score"], "status": "draft"})
                project_evidence("item", item_id, skeleton["id"],
                                 {"editorialState": "draft-editorial-ready", "meaningSource": "project-authored",
                                  "skeletonId": skeleton["id"], "finalizationDecision": "golden-example-decisions.json"})
                for source_row in source[entry_id]["cefrJ"]:
                    if source_row["recordId"] in skeleton["cefrRecordIds"]:
                        add("evidence", {"id": f"ev_b{batch}-{item_id.replace('_', '-')}-cefr-{source_row['recordId']}",
                                         "target": {"kind": "item", "id": item_id}, "source": "cefr-j",
                                         "sourceVersion": source_row["sourceVersion"],
                                         "recordId": source_row["recordId"], "metadata": source_row["metadata"]})
                add("examples", {"id": example_id, "learningItemId": item_id,
                                 "english": decision["english"], "chinese": decision["chinese"],
                                 "origin": {"source": "project"}, "status": "draft"})
                project_evidence("example", example_id, example_id,
                                 {"editorialState": "draft-editorial-ready", "textSource": "project-authored",
                                  "finalizationDecision": "golden-example-decisions.json"})
            if not entry.get("pronunciation", {}).get("displayIpa"):
                pronunciation_review.append({"entryId": entry_id, "reason": "Golden pronunciation needs learner display IPA"})
        elif selected_rows:
            ipa = selected_rows[0][4]
            if ipa == "AUTO":
                if not matched_ipa:
                    raise ValueError(f"AUTO IPA needs canonical Britfone source: {word}")
                selected_variant = PRIMARY_VARIANT_SELECTIONS.get(word, int(matched_ipa[0]["metadata"]["variant"]))
                selected_source = next((row for row in matched_ipa
                                        if int(row["metadata"]["variant"]) == selected_variant), None)
                if not selected_source:
                    raise ValueError(f"Selected Britfone variant missing: {word}/{selected_variant}")
                ipa = display_from_raw(selected_source["metadata"]["rawIpa"])
            if ipa == "PENDING" and matched_ipa:
                raise ValueError(f"PENDING IPA requires genuinely missing Britfone source: {word}")
            if ipa != "PENDING" and (ipa != learner_symbols(ipa) or (word in CONTEXTUAL_PRONUNCIATIONS and
                                               ipa != CONTEXTUAL_PRONUNCIATIONS[word][0])):
                raise ValueError(f"Display IPA violates learner convention: {word} {ipa}")
            sources = [row for row in matched_ipa if ipa != "PENDING" and ipa_letters(row["metadata"]["rawIpa"]) == ipa_letters(ipa)]
            if ipa != "PENDING" and not sources:
                raise ValueError(f"Display IPA does not match a canonical Britfone phoneme sequence: {word} {ipa}")
            raw_variants = [{"variant": int(row["metadata"]["variant"]), "ipa": row["metadata"]["rawIpa"],
                             **({"usage": row["metadata"]["usage"]} if row["metadata"].get("usage") else {}),
                             **({"context": row["metadata"]["context"]} if row["metadata"].get("context") else {})}
                            for row in matched_ipa]
            if len({row["variant"] for row in raw_variants}) != len(raw_variants):
                raise ValueError(f"Duplicate raw pronunciation variant: {word}")
            add("entries", {"id": entry_id, "kind": "word", "text": word,
                            "normalizedText": slot["normalizedWord"], "status": "draft",
                            "pronunciation": {"rawVariants": raw_variants, **({"displayIpa": ipa} if ipa != "PENDING" else {})}})
            project_evidence("entry", entry_id, entry_id,
                             {"editorialState": "draft-editorial-ready", "source": "editorial-input.tsv"})
            for row in matched_ipa:
                add("evidence", {"id": f"ev_b{batch}-{entry_id.replace('_', '-')}-britfone-{row['recordId']}",
                                 "target": {"kind": "entry", "id": entry_id}, "source": "britfone",
                                 "sourceVersion": row["sourceVersion"], "recordId": row["recordId"],
                                 "metadata": row["metadata"]})
            if (len({ipa_letters(row["ipa"]) for row in raw_variants}) > 1
                    and word not in CONTEXTUAL_PRONUNCIATIONS
                    and variant_decisions.get(word, ("unresolved", ""))[0] != "accepted"):
                pronunciation_review.append({"entryId": entry_id, "reason": "Additional Britfone variants need usage review"})
            if ipa == "PENDING":
                pronunciation_review.append({"entryId": entry_id, "reason": "Canonical Britfone pronunciation unavailable"})
            for _, pos, sense, meaning, _, authored_english, authored_chinese in selected_rows:
                skel = next((row for row in entry_skeletons if row["partOfSpeech"] == pos), None)
                if not skel:
                    raise ValueError(f"Missing matching skeleton: {word}/{pos}")
                item_id = f"itm_{entry_id[4:]}-{sense}"
                item = {"id": item_id, "entryId": entry_id, "senseKey": sense,
                        "cefrLevel": skel["cefrLevels"][0], "partOfSpeech": pos,
                        "meaning": {"primaryZh": meaning},
                        "priorityScore": selection[entry_id]["selection"]["score"], "status": "draft"}
                add("items", item)
                project_evidence("item", item_id, skel["id"],
                                 {"editorialState": "draft-editorial-ready", "meaningSource": "project-authored", "skeletonId": skel["id"]})
                for source_row in source[entry_id]["cefrJ"]:
                    if source_row["recordId"] in skel["cefrRecordIds"]:
                        add("evidence", {"id": f"ev_b{batch}-{item_id.replace('_', '-')}-cefr-{source_row['recordId']}",
                                         "target": {"kind": "item", "id": item_id}, "source": "cefr-j",
                                         "sourceVersion": source_row["sourceVersion"], "recordId": source_row["recordId"],
                                         "metadata": source_row["metadata"]})
                example_id = f"ex_{entry_id[4:]}-{sense}-batch{batch}"
                decision = selections.get((word, pos))
                candidate, edited_chinese = decision if decision else (None, None)
                english = candidate["english"] if candidate else authored_english
                chinese = edited_chinese if candidate else authored_chinese
                origin = ({"source": "tatoeba", "externalSentenceId": candidate["englishSentenceId"],
                           "externalTranslationId": candidate["mandarinTranslationId"],
                           **({"translationAdaptedByProject": True} if chinese != candidate["chinese"] else {})}
                          if candidate else {"source": "project"})
                add("examples", {"id": example_id, "learningItemId": item_id,
                                 "english": english, "chinese": chinese,
                                 "origin": origin, "status": "draft"})
                project_evidence("example", example_id, example_id,
                                 {"editorialState": "draft-editorial-ready",
                                  "textSource": "tatoeba-editorially-selected" if candidate else "project-authored",
                                  **({"candidateId": candidate["id"]} if candidate else {})})
                if candidate:
                    add("evidence", {"id": f"ev_b{batch}-{example_id.replace('_', '-')}-tatoeba-{candidate['englishSentenceId']}",
                                     "target": {"kind": "example", "id": example_id}, "source": "tatoeba",
                                     "sourceVersion": candidate["snapshotDate"],
                                     "recordId": candidate["englishSentenceId"],
                                     "metadata": {"candidateId": candidate["id"],
                                                  "translationId": candidate["mandarinTranslationId"],
                                                  "rawEnglish": candidate["english"],
                                                  "rawChinese": candidate["chinese"],
                                                  "editedChinese": chinese}})
        else:
            if matched_ipa:
                # A lexical Entry can carry source-backed pronunciation even
                # when its candidate skeleton has no approved V1 sense yet.
                selected_variant = PRIMARY_VARIANT_SELECTIONS.get(word, int(matched_ipa[0]["metadata"]["variant"]))
                selected_source = next((row for row in matched_ipa
                                        if int(row["metadata"]["variant"]) == selected_variant), None)
                if not selected_source:
                    raise ValueError(f"Selected Britfone variant missing: {word}/{selected_variant}")
                raw_variants = [{"variant": int(row["metadata"]["variant"]),
                                 "ipa": row["metadata"]["rawIpa"]}
                                for row in matched_ipa]
                add("entries", {"id": entry_id, "kind": "word", "text": word,
                                "normalizedText": slot["normalizedWord"], "status": "draft",
                                "pronunciation": {"rawVariants": raw_variants,
                                                  "displayIpa": display_from_raw(selected_source["metadata"]["rawIpa"])}})
                project_evidence("entry", entry_id, entry_id,
                                 {"editorialState": "sense-pending-pronunciation-ready",
                                  "source": "canonical-britfone"})
                for row in matched_ipa:
                    add("evidence", {"id": f"ev_b{batch}-{entry_id.replace('_', '-')}-britfone-{row['recordId']}",
                                     "target": {"kind": "entry", "id": entry_id}, "source": "britfone",
                                     "sourceVersion": row["sourceVersion"], "recordId": row["recordId"],
                                     "metadata": row["metadata"]})
            else:
                pronunciation_review.append({"entryId": entry_id,
                                             "reason": "Canonical Britfone pronunciation unavailable"})
        for skel in entry_skeletons:
            covered = any(row[1] == skel["partOfSpeech"] for row in selected_rows)
            if golden_entry:
                covered = any(item["partOfSpeech"] == skel["partOfSpeech"]
                              for item in catalog["items"] if item["entryId"] == entry_id)
            if not covered:
                if (word, skel["partOfSpeech"]) in excluded_senses:
                    excluded_review.append({"entryId": entry_id, "word": word,
                                            "skeletonId": skel["id"],
                                            "partOfSpeech": skel["partOfSpeech"],
                                            "reason": excluded_senses[(word, skel["partOfSpeech"])]})
                    continue
                if not matched_ipa and not golden_entry:
                    reason = "Canonical Britfone pronunciation unavailable; display IPA requires editorial sourcing"
                elif golden_entry:
                    reason = "Golden sense is draft or has no reviewed teaching example"
                elif skel["partOfSpeech"] in {"adverb", "auxiliary", "conjunction", "determiner", "preposition", "pronoun"}:
                    reason = "Functional or secondary POS needs contextual sense/example review"
                else:
                    reason = "Source POS alone cannot confirm a specific A1–A2 teaching sense"
                review.append({"entryId": entry_id, "word": word, "skeletonId": skel["id"],
                               "partOfSpeech": skel["partOfSpeech"],
                               "reason": REVIEW_REASONS.get((word, skel["partOfSpeech"]), reason)})

    from_items = defaultdict(list)
    from_examples = defaultdict(list)
    from_entries = {entry["id"]: entry for entry in catalog["entries"]}
    for item in catalog["items"]:
        from_items[item["entryId"]].append(item)
    for example in catalog["examples"]:
        from_examples[example["learningItemId"]].append(example)
    reviews_by_entry = defaultdict(list)
    for row in review + pronunciation_review:
        reviews_by_entry[row["entryId"]].append(row["reason"])
    skeleton_review_by_entry = defaultdict(list)
    for row in review:
        skeleton_review_by_entry[row["entryId"]].append(row)
    variant_review_ids = {row["entryId"] for row in pronunciation_review
                          if row["reason"] == "Additional Britfone variants need usage review"}
    evidence_targets = {row["target"]["id"] for row in catalog["evidence"]}
    component_qa = []
    for slot in slots:
        entry_id, word = slot["entryId"], slot["word"]
        items = from_items[entry_id]
        entry = from_entries.get(entry_id, {})
        flags = {
            "sensePending": bool(skeleton_review_by_entry[entry_id]),
            "chinesePending": any(not item["meaning"].get("primaryZh") for item in items),
            "examplePending": any(not from_examples[item["id"]] for item in items),
            "primaryIpaPending": not bool(entry.get("pronunciation", {}).get("displayIpa")),
            "alternateVariantPending": entry_id in variant_review_ids,
            "noFormalSense": not bool(items),
            "missingBritfoneRaw": not bool([row for row in source[entry_id]["britfone"]
                                            if row.get("matchedForm", "").casefold() == word.casefold()]),
            "sourcePending": bool(items) and (entry_id not in evidence_targets or any(
                item["id"] not in evidence_targets or any(
                    example["id"] not in evidence_targets for example in from_examples[item["id"]])
                for item in items)),
            "goldenEditorialPending": entry_id in golden_entries and any(
                item["id"] in golden_item_ids and item["status"] == "draft" for item in items),
        }
        item_qa = []
        for item in items:
            example_ready = bool(from_examples[item["id"]])
            meaning_ready = bool(item["meaning"].get("primaryZh"))
            source_ready = entry_id in evidence_targets and item["id"] in evidence_targets and all(
                example["id"] in evidence_targets for example in from_examples[item["id"]])
            item_qa.append({"itemId": item["id"], "senseReady": bool(item.get("senseKey") and item.get("partOfSpeech") and item.get("cefrLevel")),
                            "chineseReady": meaning_ready, "exampleReady": example_ready,
                            "sourceReady": source_ready,
                            "primaryIpaReady": not flags["primaryIpaPending"],
                            "coreContentReady": meaning_ready and example_ready and not flags["primaryIpaPending"],
                            "editorialStatus": item["status"]})
        component_qa.append({"entryId": entry_id, "word": word, "flags": flags,
                             "pronunciationNote": CONTEXTUAL_PRONUNCIATIONS.get(word, (None, None))[1]
                             or UNRESOLVED_VARIANT_NOTES.get(word)
                             or variant_decisions.get(word, (None, None))[1],
                             "items": item_qa})
    qa_by_entry = {row["entryId"]: row for row in component_qa}
    complete = [row["entryId"] for row in component_qa if not any(row["flags"].values())]
    duplicate_items = len({(item["entryId"], item["senseKey"]) for item in catalog["items"]}) != len(catalog["items"])
    missing_meanings = [item["id"] for item in catalog["items"] if not item["meaning"]["primaryZh"]]
    if duplicate_items or missing_meanings:
        raise ValueError("Duplicate sense or required meaning missing")
    missing_required = []
    for item in catalog["items"]:
        if not from_examples[item["id"]]:
            missing_required.append({"itemId": item["id"], "field": "teachingExample"})
        if not from_entries[item["entryId"]].get("pronunciation", {}).get("displayIpa"):
            missing_required.append({"itemId": item["id"], "field": "entryDisplayIpa"})
    golden_ids = {kind: {row["id"] for row in golden[kind]} for kind in ("entries", "items", "examples")}
    regression = []
    for kind in ("entries", "items", "examples"):
        original = {row["id"]: row for row in golden[kind]}
        for row in catalog[kind]:
            if row["id"] in golden_ids[kind]:
                restored = json.loads(json.dumps(row))
                if kind == "entries" and "pronunciation" in restored:
                    restored["pronunciation"].pop("displayIpa", None)
                if restored != original[row["id"]]:
                    regression.append(row["id"])
    if regression:
        raise ValueError(f"Golden regression: {regression}")
    selected_variants = []
    for entry in catalog["entries"]:
        pronunciation = entry.get("pronunciation", {})
        shown = pronunciation.get("displayIpa")
        if not shown:
            continue
        if not shown.startswith("/") or not shown.endswith("/") or shown != learner_symbols(shown):
            raise ValueError(f"Invalid learner IPA symbols or delimiters: {entry['id']}")
        canonical = [row for row in source[entry["id"]]["britfone"]
                     if row.get("matchedForm", "").casefold() == entry["text"].casefold()]
        selected = [row for row in canonical if display_matches_raw(row["metadata"]["rawIpa"], shown)]
        if not selected:
            raise ValueError(f"Learner IPA needs a traceable Britfone variant: {entry['id']} {shown}")
        # A monosyllable may display identically with or without an implicit
        # lexical stress mark; retain the first canonical record as provenance.
        chosen = selected[0]
        if not any(raw["variant"] == int(chosen["metadata"]["variant"])
                   and raw["ipa"] == chosen["metadata"]["rawIpa"] for raw in pronunciation["rawVariants"]):
            raise ValueError(f"Selected variant missing from Entry raw data: {entry['id']}")
        if entry["id"] in display and (shown != display[entry["id"]]["displayIpa"] or
                                        int(chosen["metadata"]["variant"]) != display[entry["id"]]["sourceVariant"]):
            raise ValueError(f"Vertical Slice pronunciation changed: {entry['id']}")
        if len({(raw["variant"], raw["ipa"]) for raw in pronunciation["rawVariants"]}) != len(pronunciation["rawVariants"]):
            raise ValueError(f"Duplicate pronunciation variant: {entry['id']}")
        note = (CONTEXTUAL_PRONUNCIATIONS.get(entry["text"], (None, ""))[1]
                or UNRESOLVED_VARIANT_NOTES.get(entry["text"], ""))
        for noted_ipa in re.findall(r"/[^/]+/", note):
            if not any(display_matches_raw(row["metadata"]["rawIpa"], noted_ipa) for row in canonical):
                raise ValueError(f"Untraceable pronunciation note: {entry['id']} {noted_ipa}")
        selected_variants.append({"entryId": entry["id"], "source": "britfone",
                                  "recordId": chosen["recordId"],
                                  "variant": int(chosen["metadata"]["variant"])})
    ipa_audit = {"scannedDisplayEntries": len(selected_variants), "invalidDisplayEntries": 0,
                 "untraceableDisplays": 0, "untraceableNotes": 0, "duplicatePronunciations": 0,
                 "selectedVariants": selected_variants}
    sample = []
    for position in sample_positions:
        slot = slots[position - start]
        entry = from_entries.get(slot["entryId"])
        item_rows = []
        for item in from_items[slot["entryId"]]:
            example = from_examples[item["id"]][0] if from_examples[item["id"]] else None
            item_component = next(q for q in qa_by_entry[slot["entryId"]]["items"] if q["itemId"] == item["id"])
            item_pending = (["chinesePending"] if not item_component["chineseReady"] else []) + \
                           (["sourcePending"] if not item_component["sourceReady"] else []) + \
                           (["examplePending"] if not item_component["exampleReady"] else []) + \
                           (["primaryIpaPending"] if not item_component["primaryIpaReady"] else []) + \
                           (["alternateVariantPending"] if qa_by_entry[slot["entryId"]]["flags"]["alternateVariantPending"] else []) + \
                           (["goldenEditorialPending"] if item["id"] in golden_item_ids and item["status"] == "draft" else [])
            item_rows.append({"learningItemId": item["id"], "partOfSpeech": item["partOfSpeech"],
                              "cefr": item["cefrLevel"], "chineseMeaning": item["meaning"]["primaryZh"],
                              "displayIpa": entry.get("pronunciation", {}).get("displayIpa") if entry else None,
                              "englishExample": example["english"] if example else None,
                              "chineseExample": example["chinese"] if example else None,
                              "exampleSource": example["origin"]["source"] if example else None,
                              "status": item["status"], "componentStatus": item_component,
                              "pendingComponents": item_pending})
        sample.append({"position": position, "entryId": slot["entryId"], "english": slot["word"],
                       "items": item_rows, "status": "complete" if slot["entryId"] in complete else "componentReview",
                       "reviewFlags": qa_by_entry[slot["entryId"]]["flags"],
                       "pronunciationNote": qa_by_entry[slot["entryId"]]["pronunciationNote"],
                       "uncoveredPos": [row["partOfSpeech"] for row in skeleton_review_by_entry[slot["entryId"]]],
                       "reviewReasons": reviews_by_entry[slot["entryId"]]})
    if len(sample) != len(sample_positions) or any(not row["items"] and not row["reviewReasons"] for row in sample):
        raise ValueError("Sample lacks content or review reason")
    sample_items = [item for row in sample for item in row["items"]]
    if not ({"A1", "A2"} <= {item["cefr"] for item in sample_items}
            and {"noun", "verb", "adjective", "adverb"} <= {item["partOfSpeech"] for item in sample_items}
            and any(len(row["items"]) > 1 for row in sample)
            and any(len(source[row["entryId"]]["britfone"]) > 1 for row in sample)
            and {"tatoeba", "project"} <= {item["exampleSource"] for item in sample_items}
            and any(row["status"] == "componentReview" for row in sample)):
        raise ValueError("Fixed sample does not cover required editorial cases")
    scope = {"version": version, "source": "core-word-list-v1.json", "curriculumPositions": [start, end],
             "coreListSha256": sha(core_path),
             "entries": [{"position": i, "entryId": slot["entryId"], "word": slot["word"],
                          "skeletonIds": [row["id"] for row in skeletons[slot["entryId"]]]}
                         for i, slot in enumerate(slots, start)]}
    report = {"version": version, "targetCoreWords": len(slots),
              "underlyingEntries": len({id for slot in slots for id in slot["sourceEntryIds"]}),
              "skeletons": sum(len(v) for v in skeletons.values()), "formalLearningItems": len(catalog["items"]),
              "averageItemsPerWord": round(len(catalog["items"]) / len(slots), 3),
              "completedCoreWords": len(complete), "needsReviewCoreWords": len(slots) - len(complete),
              "componentCounts": {
                  "unit": "coreWords", "fullyComplete": len(complete),
                  **{key: sum(row["flags"][key] for row in component_qa)
                     for key in ("sensePending", "chinesePending", "examplePending", "primaryIpaPending",
                                 "noFormalSense", "missingBritfoneRaw", "sourcePending", "goldenEditorialPending")},
                  "alternateVariantPending": sum(row["flags"]["alternateVariantPending"] for row in component_qa),
                  "onlyAlternateVariantPending": sum(row["flags"]["alternateVariantPending"] and
                                                     not any(value for key, value in row["flags"].items()
                                                             if key != "alternateVariantPending") for row in component_qa),
                  "coreContentReadyItems": sum(item["coreContentReady"] for row in component_qa for item in row["items"]),
              },
              "withoutAnyFormalItem": sum(not from_items[slot["entryId"]] for slot in slots),
              "displayIpaEntries": sum(bool(entry.get("pronunciation", {}).get("displayIpa")) for entry in catalog["entries"]),
              "pronunciationNeedsReview": len(pronunciation_review),
              "chineseMeanings": sum(bool(item["meaning"]["primaryZh"]) for item in catalog["items"]),
              "formalExamples": len(catalog["examples"]),
              "tatoebaAdopted": sum(example["origin"]["source"] == "tatoeba" for example in catalog["examples"]),
              "tatoebaSelectedFromPool": len(selections),
              "projectAuthoredExamples": sum(example["origin"]["source"] == "project" for example in catalog["examples"]),
              "goldenReused": {kind: sum(row["id"] in golden_ids[kind] for row in catalog[kind])
                               for kind in ("entries", "items", "examples")},
              "needsEditorialReviewSkeletons": len(review), "duplicateIds": 0,
              "duplicateLearningItems": 0, "missingRequiredFields": {"count": len(missing_required), "details": missing_required}, "goldenRegressions": 0,
              "sourceConflicts": 0,
              "sourceConflictDetails": [],
              "displayIpaAudit": ipa_audit,
              "inputSha256": {"coreList": sha(core_path), "skeletons": sha(skeleton_path),
                              "sourceEvidence": sha(evidence_path), "candidatePool": sha(candidates_path),
                              "golden": sha(golden_path), "editorialInput": sha(input_path),
                              "tatoebaSelections": sha(selection_path),
                              "displayIpaSupplement": sha(display_path),
                              "goldenExampleDecisions": sha(final_examples_path)}}
    report["inputSha256"]["senseAdjudications"] = sha(sense_decisions_path)
    report["inputSha256"]["variantAdjudications"] = sha(variant_decisions_path)
    if batch >= 2:
        previous = [read(ROOT / f"data/learning-content/batch-{n}/catalog.json") for n in range(1, batch)]
        overlaps = {kind: set().union(*(set(row["id"] for row in earlier[kind]) for earlier in previous))
                    & {row["id"] for row in catalog[kind]}
                    for kind in ("entries", "items", "examples")}
        if any(overlaps.values()):
            raise ValueError(f"Stable ID conflict with an earlier batch: {overlaps}")
        if len({row["id"] for row in catalog["entries"]}) != len(catalog["entries"]):
            raise ValueError("Duplicate Batch 2 Entry")
        if len({row["id"] for row in catalog["examples"]}) != len(catalog["examples"]):
            raise ValueError("Duplicate Batch 2 Example")
        report.update({"duplicateEntries": 0, "duplicateExamples": 0, "stableIdConflicts": 0})
        word_counts = {"targetCoreWords": len(slots), "underlyingEntries": report["underlyingEntries"],
                       "skeletons": report["skeletons"], "formalLearningItems": len(catalog["items"]),
                       "fullyComplete": len(complete),
                       **{key: report["componentCounts"][key] for key in
                          ("sensePending", "chinesePending", "examplePending", "primaryIpaPending",
                           "alternateVariantPending", "noFormalSense", "missingBritfoneRaw")},
                       "displayIpaEntries": report["displayIpaEntries"],
                       "chineseMeanings": report["chineseMeanings"], "formalExamples": report["formalExamples"]}
        source_counts = {"tatoebaAdopted": report["tatoebaAdopted"],
                         "projectAuthoredExamples": report["projectAuthoredExamples"]}
        integrity_counts = {key: report[key] for key in
                            ("duplicateEntries", "duplicateLearningItems", "duplicateExamples",
                             "stableIdConflicts", "sourceConflicts", "goldenRegressions")}
        metric = lambda count, denominator: {"count": count, "percent": round(100 * count / denominator, 1),
                                             "denominator": denominator}
        report["metrics"] = {
            "scopeAndContent": {key: metric(count, len(slots)) for key, count in word_counts.items()},
            "exampleSources": {key: metric(count, len(catalog["examples"])) for key, count in source_counts.items()},
            "integrity": {key: metric(count, len(slots)) for key, count in integrity_counts.items()},
        }
        if batch == 3:
            report["metrics"]["reviewedReuse"] = {
                kind: metric(report["goldenReused"][kind], len(catalog[kind]))
                for kind in ("entries", "items", "examples")
            }
    focus_words = {"a", "an", "be", "can", "to", "ability", "adult", "average", "appropriate", "bank", "bear"}
    review_data = {"version": version, "skeletons": review,
                   "excludedSkeletons": excluded_review, "pronunciation": pronunciation_review,
                   "variantAdjudications": [{"entryId": slot["entryId"], "word": slot["word"],
                                             "decision": variant_decisions[slot["word"]][0],
                                             "reason": variant_decisions[slot["word"]][1]}
                                            for slot in slots if slot["word"] in variant_decisions],
                   "componentQa": [row for row in component_qa if any(row["flags"].values()) or row["word"] in focus_words]}
    sample_data = {"version": version, "selection": "fixed curriculum positions", "entries": sample,
                   "automaticCheckPassed": True}
    for name, data in (("scope.json", scope), ("catalog.json", catalog), ("editorial-review.json", review_data),
                       ("qa-report.json", report), ("sample-review.json", sample_data)):
        write(name, data, check, output_dir)
    markdown = [f"# Batch {batch} Sample Review", "", "Fixed curriculum positions; draft content is not published.", "",
                "| # | English | POS / CEFR | 中文义 | Primary IPA | Pronunciation note | English example | 中文例句 | 来源 | 内容状态 | 待审核组件 |",
                "| ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for row in sample:
        items = row["items"] or [None]
        for item in items:
            markdown.append("| " + " | ".join([
                str(row["position"]), row["english"],
                f"{item['partOfSpeech']} / {item['cefr']}" if item else "—",
                item["chineseMeaning"] if item else "—",
                (item["displayIpa"] or "—") if item else "—",
                row["pronunciationNote"] or ("额外读音变体用法待核对" if row["reviewFlags"]["alternateVariantPending"] else "—"),
                (item["englishExample"] or "—") if item else "—",
                (item["chineseExample"] or "—") if item else "—",
                (item["exampleSource"] or "—") if item else "—",
                (item["status"] + ("; core ready" if item["componentStatus"]["coreContentReady"] else "; core pending")) if item else "—",
                ("item: " + (", ".join(item["pendingComponents"]) or "—") if item else "item: noFormalSense") +
                ("; other POS: " + ", ".join(row["uncoveredPos"]) + " sensePending" if row["uncoveredPos"] else ""),
            ]) + " |")
    write("sample-review.md", "\n".join(markdown) + "\n", check, output_dir)
    return report


if __name__ == "__main__":
    print(json.dumps(produce(check="--check" in sys.argv,
                             batch=3 if "--batch=3" in sys.argv else
                             2 if "--batch=2" in sys.argv else 1), ensure_ascii=False, indent=2))
