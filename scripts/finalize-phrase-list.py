"""Freeze the small A1–A2 phrase selection without producing teaching content.

Run from the project root. --check compares all generated artifacts byte for byte.
"""

import argparse
import csv
import json
import re
from collections import Counter, defaultdict, deque
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "data/learning-content/phrase-list-v1"
VERSION = "a1-a2-phrase-list-v1"
TYPES = ("phrasal-verb", "prepositional-verb", "preposition", "adverbial", "collocation", "grammar", "conjunction", "compound-noun")
DOMAINS = ("daily", "travel", "business")
GOLDEN = ROOT / "data/learning-content/pilot/golden-catalog.json"
CORE = ROOT / "data/learning-content/core-word-selection-v1/core-word-list-v1.json"
TATOEBA = ROOT / "data/learning-content/core-word-selection-v1/example-candidate-pool-v1.json"
SAMPLE_MUST = (
    "get up", "in front of", "ask for help", "would like to", "ice cream",
    "next to", "have to", "bus stop", "credit card", "post office",
    "take off", "on time", "by the way", "in the morning", "on the left",
    "as well as", "take care of", "make a mistake", "out of order", "customer service",
)
# The frozen Core Word List already owns ent_make-up for the hyphenated noun.
ID_OVERRIDES = {"make up": "ent_make-up-verb-phrase"}
INFLECTED_DUPLICATES = {
    "looks after": "look after", "looked after": "look after", "looking after": "look after",
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def normalize(text):
    return " ".join(text.casefold().split())


def entry_id(text):
    slug = re.sub(r"[^a-z0-9]+", "-", normalize(text)).strip("-")
    if not slug:
        raise ValueError(f"No stable slug for {text!r}")
    return "ent_" + slug


def load_candidates():
    with (BASE / "candidate-review.tsv").open(encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle, delimiter="\t"))
    seen = set()
    for row in rows:
        text = row["phrase"]
        key = normalize(text)
        if text != key or (row["decision"] == "selected" and len(text.split()) < 2) or key in seen:
            raise ValueError(f"Duplicate or invalid multiword form: {text}")
        seen.add(key)
        if row["suggestedCEFR"] not in ("A1", "A2") or row["type"] not in TYPES:
            raise ValueError(f"Invalid level/type: {text}")
        if row["decision"] not in ("selected", "excluded") or row["multipleBasicSenses"] not in ("yes", "no"):
            raise ValueError(f"Invalid decision/sense marker: {text}")
        if not row["teachingIntentZh"] or not row["reviewReasonZh"]:
            raise ValueError(f"Missing editorial review: {text}")
        domains = row["domains"].split(",")
        if not domains or any(domain not in DOMAINS for domain in domains):
            raise ValueError(f"Invalid domain: {text}")
    return rows


def order_selected(rows):
    """Editorial seed order inside each type; gradual A1/A2 mix across types."""
    frozen = [row for row in rows if row["decision"] == "selected"]
    if all(row.get("frozenOrder") for row in frozen):
        numbers = [int(row["frozenOrder"]) for row in frozen]
        if sorted(numbers) != list(range(1, len(frozen) + 1)):
            raise ValueError("Invalid frozen phrase order")
        return sorted(frozen, key=lambda row: int(row["frozenOrder"]))
    queues = {level: {kind: deque(row for row in rows if row["decision"] == "selected" and row["suggestedCEFR"] == level and row["type"] == kind)
                      for kind in TYPES} for level in ("A1", "A2")}
    cycle = ("phrasal-verb", "collocation", "grammar", "adverbial", "compound-noun", "prepositional-verb", "preposition", "conjunction")
    result = []
    while any(queues[level][kind] for level in queues for kind in TYPES):
        # Basic structures lead; A2 is introduced from the first wave instead of delayed until A1 is exhausted.
        preferred_level = "A1" if len(result) < 8 or len(result) % 3 != 2 else "A2"
        type_index = len(result) % len(cycle)
        type_options = cycle[type_index:] + cycle[:type_index]
        option = next(((level, kind) for level in (preferred_level, "A2" if preferred_level == "A1" else "A1")
                       for kind in type_options if queues[level][kind]), None)
        if option is None:
            raise ValueError("Ordering stalled")
        level, kind = option
        result.append(queues[level][kind].popleft())
    return result


def find_tatoeba_occurrences(rows):
    # This word-level candidate pool is not a phrase frequency corpus or semantic review.
    sentences = read_json(TATOEBA)["entries"]
    unique = {}
    for sentence in sentences:
        unique.setdefault(sentence["englishSentenceId"], sentence)
    records = list(unique.values())
    found = {}
    for row in rows:
        phrase = row["phrase"]
        pattern = re.compile(r"(?<![A-Za-z])" + re.escape(phrase).replace(r"\ ", r"\s+") + r"(?![A-Za-z])", re.I)
        matches = [record for record in records if pattern.search(record["english"])]
        if matches:
            match = min(matches, key=lambda record: (len(record["english"]), record["englishSentenceId"]))
            found[phrase] = {"source": "tatoeba", "sourceVersion": "2026-09-26", "recordId": match["englishSentenceId"],
                             "scope": "unreviewed-surface-occurrence-only"}
    return found


def build():
    rows = load_candidates()
    if any(not any(row["phrase"] == variant and row["decision"] == "excluded" for row in rows)
           for variant in INFLECTED_DUPLICATES):
        raise ValueError("Inflected duplicate audit is incomplete")
    selected = order_selected(rows)
    golden = read_json(GOLDEN)
    golden_phrases = {entry["normalizedText"]: entry for entry in golden["entries"] if entry["kind"] == "phrase"}
    golden_items = defaultdict(list)
    for item in golden["items"]:
        golden_items[item["entryId"]].append(item)
    cefr_evidence = {evidence["target"]["id"]: evidence for evidence in golden["evidence"] if evidence["source"] == "cefr-j"}
    core = read_json(CORE)["entries"]
    core_ids = {entry["entryId"] for entry in core}
    core_texts = {normalize(entry["word"]) for entry in core}
    occurrences = find_tatoeba_occurrences(selected)

    entries = []
    for order, row in enumerate(selected, 1):
        phrase = row["phrase"]
        old = golden_phrases.get(phrase)
        eid = old["id"] if old else ID_OVERRIDES.get(phrase, entry_id(phrase))
        source = []
        if old:
            source.append({"source": "golden", "contentVersion": golden["contentVersion"], "entryId": eid,
                           "learningItemIds": [item["id"] for item in golden_items[eid]]})
            for item in golden_items[eid]:
                if item["cefrLevel"] != row["suggestedCEFR"]:
                    raise ValueError(f"Golden CEFR conflict: {phrase}")
                evidence = cefr_evidence.get(item["id"])
                if evidence:
                    source.append({"source": "cefr-j", "sourceVersion": evidence["sourceVersion"],
                                   "recordId": evidence["recordId"], "scope": "phrase-and-level"})
        if phrase in occurrences:
            source.append(occurrences[phrase])
        if eid in core_ids or normalize(phrase) in core_texts:
            raise ValueError(f"Core word collision: {phrase}")
        entries.append({
            "order": order, "phraseId": eid, "text": phrase, "standardSpelling": phrase,
            "normalizedText": normalize(phrase), "recommendedCEFR": row["suggestedCEFR"],
            "cefrBasis": "cefr-j-1.6" if any(e["source"] == "cefr-j" for e in source) else "project-editorial",
            "type": row["type"], "domains": row["domains"].split(","),
            "primaryTeachingUseZh": row["teachingIntentZh"], "selectionReasonZh": row["reviewReasonZh"],
            "multipleBasicSenses": row["multipleBasicSenses"] == "yes",
            "reusesExistingEntry": bool(old), "existingEntryId": eid if old else None,
            "sourceEvidence": source, "reviewStatus": "project-editorial-reviewed",
            "orderingBand": 1 if order <= 50 else 2 if order <= 125 else 3 if order <= 200 else 4,
        })
    ids = [entry["phraseId"] for entry in entries]
    if len(set(ids)) != len(ids) or len(entries) != 250:
        raise ValueError("Phrase ID collision or selection is not 250")
    if set(golden_phrases) - {entry["normalizedText"] for entry in entries}:
        raise ValueError("Missing reviewed Golden phrase")

    phrase_list = {"version": VERSION, "selectionStatus": "locked-v1", "contentKind": "phrase",
                   "note": "Selection artifact, not a LearningContentCatalog; new Entry IDs are reserved, not published or loaded by Repository.",
                   "orderingMethod": "V1 positions are frozen in candidate-review.tsv. The original order used basic A1 phrases followed by an A1/A2 and type mix; later metadata corrections never recalculate positions. Four bands progress from foundation to extension.",
                   "entries": entries}
    exclusions = [{"phrase": row["phrase"], "reasonZh": row["reviewReasonZh"]} for row in rows if row["decision"] == "excluded"]
    candidate_audit = {"version": VERSION, "initialCandidates": len(rows), "deduplicatedCandidates": len(rows) - len(INFLECTED_DUPLICATES),
                       "selected": len(entries), "excluded": exclusions,
                       "inflectedVariantsMerged": INFLECTED_DUPLICATES,
                       "sourceInput": "candidate-review.tsv; one editorial decision per proposed canonical phrase"}
    type_counts = Counter(entry["type"] for entry in entries)
    domain_counts = Counter(domain for entry in entries for domain in entry["domains"])
    qa = {"version": VERSION, "initialCandidates": len(rows), "deduplicatedCandidates": len(rows) - len(INFLECTED_DUPLICATES),
          "selected": len(entries), "cefr": dict(sorted(Counter(entry["recommendedCEFR"] for entry in entries).items())),
          "types": dict(sorted(type_counts.items())), "domains": dict(sorted(domain_counts.items())),
          "reusedExistingEntry": sum(entry["reusesExistingEntry"] for entry in entries),
          "newPhraseEntryIdsReserved": sum(not entry["reusesExistingEntry"] for entry in entries),
          "multipleBasicSenses": sum(entry["multipleBasicSenses"] for entry in entries),
          "explicitCEFRJAndGoldenPhraseEvidence": sum(any(e["source"] == "cefr-j" for e in entry["sourceEvidence"]) for entry in entries),
          "tatoebaUnreviewedSurfaceOccurrences": sum(any(e["source"] == "tatoeba" for e in entry["sourceEvidence"]) for entry in entries),
          "projectEditorialLevelJudgments": sum(entry["cefrBasis"] == "project-editorial" for entry in entries),
          "pendingHumanReview": 0, "reviewMethod": "Project editorial screening by Codex; no external corpus validation or user acceptance implied.",
          "excluded": len(exclusions), "exclusionReasons": exclusions,
          "inflectedVariantDuplicatesRemoved": len(INFLECTED_DUPLICATES),
          "duplicatePhrase": 0, "duplicateId": 0, "coreWordCollisions": 0,
          "resolvedCoreIdCollisions": [{"phrase": "make up", "coreWord": "make-up", "phraseId": ID_OVERRIDES["make up"]}],
          "sourceLimitation": "Only 6 Golden phrase CEFR-J rows are in the committed selected source; ignored full CEFR-J/NGSL source cache is unavailable here. NGSL and NGSL-Spoken word ranks are never used as phrase frequencies. Tatoeba matches attest only surface occurrence in an unreviewed, word-sampled pool; absence has no frequency meaning.",
          "repositoryCompatibility": "No ContentRepository or published catalog changed; six existing Golden Entry IDs retained and 244 new IDs reserved for later content production."}
    sample_by_text = {entry["text"]: entry for entry in entries}
    chosen = {sample_by_text[text]["order"] for text in SAMPLE_MUST}
    chosen.update(1 + round(index * 249 / 19) for index in range(20))
    while len(chosen) < 40:
        remaining = (position for position in range(1, 251) if position not in chosen)
        chosen.add(max(remaining, key=lambda position: (min(abs(position - fixed) for fixed in chosen), -position)))
    sample = [entries[position - 1] for position in sorted(chosen)]
    if len(sample) != 40:
        raise ValueError("Sample is not 40")
    header = ["# A1–A2 Phrase List V1｜固定 40 词组验收样本", "", "固定方法：20 个必检覆盖项 + 20 个全程等距位置；重合时补最大空档，按正式课程顺序展示。简短用途不是正式中文教学释义。", "", "| 顺序 | 词组 | CEFR | 类型 | 主要教学用途 | 选择理由 | 来源 | 人工确认 |", "| ---: | --- | --- | --- | --- | --- | --- | --- |"]
    for entry in sample:
        source_names = {e["source"] for e in entry["sourceEvidence"]}
        sources = "CEFR-J 1.6 + Golden" if "cefr-j" in source_names else "项目编辑判断"
        if "tatoeba" in source_names:
            sources += "；Tatoeba 仅词面例"
        reason = entry["selectionReasonZh"].replace("|", "／")
        header.append(f"| {entry['order']} | {entry['text']} | {entry['recommendedCEFR']} | {entry['type']} | {entry['primaryTeachingUseZh']} | {reason} | {sources} | 建议用户抽样验收 |")
    outputs = {
        "phrase-list-v1.json": phrase_list, "candidate-audit.json": candidate_audit,
        "qa-report.json": qa, "sample-review.md": "\n".join(header) + "\n",
    }
    return outputs


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    outputs = build()
    for name, value in outputs.items():
        text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        path = BASE / name
        if args.check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                raise SystemExit(f"Out of date: {path}")
        else:
            path.write_text(text, encoding="utf-8")
    print("Phrase List V1 verified" if args.check else "Phrase List V1 generated")


if __name__ == "__main__":
    main()
